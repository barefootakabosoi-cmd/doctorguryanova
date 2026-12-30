import type { IntegrationId, TenantId } from "../../ai-business-director-core/src/contracts";
import type { CredentialEnvelopeStore } from "../../ai-business-director-integration-lifecycle/src/credential-vault";
import { assertCredentialEnvelope, serializeCredentialEnvelope } from "../../ai-business-director-integration-lifecycle/src/credential-envelope-contract";
import type { EncryptedCredentialEnvelope } from "../../ai-business-director-integration-lifecycle/src/credential-envelope-contract";
import type { SqlConnection } from "./sql";

type Row = Record<string, unknown>;

function parseEnvelope(value: unknown): EncryptedCredentialEnvelope {
  const parsed = typeof value === "string" ? JSON.parse(value) as unknown : value;
  try {
    assertCredentialEnvelope(parsed);
    return parsed;
  } catch {
    throw new Error("Database returned an unsupported credential envelope.");
  }
}

/**
 * Must be constructed with a connection inside PostgresTenantUnitOfWork (or a
 * dedicated credential-writer UoW that sets app.tenant_id and revalidates the
 * owner membership). The table has FORCE RLS and no grants to the read-only
 * AI-BD runtime role. This class never accepts or returns plaintext secrets.
 */
export class PostgresCredentialEnvelopeStore implements CredentialEnvelopeStore {
  constructor(private readonly connection: SqlConnection) {}

  async put(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    purpose: "oauth_tokens" | "pkce_verifier" | "provider_api_key";
    envelope: EncryptedCredentialEnvelope;
    expiresAt?: string;
  }): Promise<void> {
    if (!input.tenantId || !input.integrationId ||
        !/^[A-Za-z0-9._-]{2,64}$/.test(input.provider) ||
        (input.purpose === "pkce_verifier" && !input.expiresAt)) {
      throw new Error("Invalid tenant-scoped credential envelope identity.");
    }
    // Serialize through the single application contract, then ask PostgreSQL
    // to evaluate the exact CHECK predicates against the exact JSONB payload.
    // This turns a generic SQLSTATE 23514 into field-level, value-free diagnostics.
    const serializedEnvelope = serializeCredentialEnvelope(input.envelope);
    const databaseCheck = await this.connection.query<{
      object_ok: number | string | boolean; required_fields_ok: number | string | boolean; version_ok: number | string | boolean;
      algorithm_ok: number | string | boolean; aad_version_ok: number | string | boolean; iv_length_ok: number | string | boolean;
      ciphertext_length_ok: number | string | boolean; key_id_length_ok: number | string | boolean;
    }>(
      `SELECT
         CASE WHEN jsonb_typeof($1::jsonb) = 'object' THEN 1 ELSE 0 END AS object_ok,
         CASE WHEN ($1::jsonb ?& ARRAY['version','algorithm','aadVersion','keyId','iv','ciphertext']) THEN 1 ELSE 0 END AS required_fields_ok,
         CASE WHEN ($1::jsonb->>'version') = '1' THEN 1 ELSE 0 END AS version_ok,
         CASE WHEN ($1::jsonb->>'algorithm') = 'A256GCM' THEN 1 ELSE 0 END AS algorithm_ok,
         CASE WHEN ($1::jsonb->>'aadVersion') = '1' THEN 1 ELSE 0 END AS aad_version_ok,
         CASE WHEN length($1::jsonb->>'iv') BETWEEN 16 AND 32 THEN 1 ELSE 0 END AS iv_length_ok,
         CASE WHEN length($1::jsonb->>'ciphertext') BETWEEN 24 AND 90000 THEN 1 ELSE 0 END AS ciphertext_length_ok,
         CASE WHEN length($1::jsonb->>'keyId') BETWEEN 1 AND 64 THEN 1 ELSE 0 END AS key_id_length_ok`,
      [serializedEnvelope],
    );
    const checks = databaseCheck.rows[0];
    const isPassed = (value: unknown): boolean => value === 1 || value === "1" || value === true || value === "t" || value === "true";
    const failedFields = checks ? ([
      ["object", checks.object_ok],
      ["required_fields", checks.required_fields_ok],
      ["version", checks.version_ok],
      ["algorithm", checks.algorithm_ok],
      ["aadVersion", checks.aad_version_ok],
      ["iv_length", checks.iv_length_ok],
      ["ciphertext_length", checks.ciphertext_length_ok],
      ["keyId_length", checks.key_id_length_ok],
    ] as const).filter(([, valid]) => !isPassed(valid)).map(([field]) => field) : ["database_preflight"];
    if (failedFields.length) {
      const error = new Error("CREDENTIAL_ENVELOPE_VALIDATION_FAILED") as Error & { envelopeValidationFailures: string[] };
      error.name = "CredentialEnvelopeValidationError";
      error.envelopeValidationFailures = [...failedFields];
      throw error;
    }
    await this.connection.query(
      `INSERT INTO ai_business_director.integration_credential_envelopes
        (tenant_id,integration_id,provider,purpose,envelope,expires_at,updated_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6::timestamptz,now())
       ON CONFLICT (tenant_id,integration_id,provider,purpose)
       DO UPDATE SET envelope=EXCLUDED.envelope, expires_at=EXCLUDED.expires_at, updated_at=now()`,
      [input.tenantId, input.integrationId, input.provider, input.purpose,
        serializedEnvelope, input.expiresAt ?? null],
    );
  }

  async get(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    purpose: "oauth_tokens" | "pkce_verifier" | "provider_api_key";
  }): Promise<EncryptedCredentialEnvelope | null> {
    const result = await this.connection.query<Row>(
      `SELECT envelope FROM ai_business_director.integration_credential_envelopes
       WHERE tenant_id=$1 AND integration_id=$2 AND provider=$3 AND purpose=$4
         AND (expires_at IS NULL OR expires_at > now())
       LIMIT 1`,
      [input.tenantId, input.integrationId, input.provider, input.purpose],
    );
    return result.rows[0] ? parseEnvelope(result.rows[0].envelope) : null;
  }

  async delete(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    purpose: "oauth_tokens" | "pkce_verifier" | "provider_api_key";
  }): Promise<void> {
    await this.connection.query(
      `DELETE FROM ai_business_director.integration_credential_envelopes
       WHERE tenant_id=$1 AND integration_id=$2 AND provider=$3 AND purpose=$4`,
      [input.tenantId, input.integrationId, input.provider, input.purpose],
    );
  }
}
