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

    // Validate the canonical envelope, but bind the object itself to $5::jsonb.
    // postgres.js v4 serializes values according to the server-requested type;
    // passing a pre-serialized string makes it JSON.stringify that string again,
    // so PostgreSQL receives a JSON string scalar instead of an object.
    serializeCredentialEnvelope(input.envelope);
    const values = [
      input.tenantId,
      input.integrationId,
      input.provider,
      input.purpose,
      input.envelope,
      input.expiresAt ?? null,
    ];

    // Diagnose the exact fifth bind parameter with the same six-value binding
    // shape as INSERT. This is intentionally temporary until the driver/JSONB
    // transport discrepancy is resolved; only booleans and field names escape.
    const probe = await this.connection.query<{
      object_ok: boolean;
      required_fields_ok: boolean;
      version_ok: boolean;
      algorithm_ok: boolean;
      aad_version_ok: boolean;
      iv_length_ok: boolean;
      ciphertext_length_ok: boolean;
      key_id_length_ok: boolean;
    }>(
      `SELECT
         length($1::text) > 0 AS tenant_id_bound,
         length($2::text) > 0 AS integration_id_bound,
         length($3::text) > 0 AS provider_bound,
         length($4::text) > 0 AS purpose_bound,
         jsonb_typeof($5::jsonb) = 'object' AS object_ok,
         ($5::jsonb ?& ARRAY['version','algorithm','aadVersion','keyId','iv','ciphertext']) AS required_fields_ok,
         ($5::jsonb->>'version') = '1' AS version_ok,
         ($5::jsonb->>'algorithm') = 'A256GCM' AS algorithm_ok,
         ($5::jsonb->>'aadVersion') = '1' AS aad_version_ok,
         length($5::jsonb->>'iv') BETWEEN 16 AND 32 AS iv_length_ok,
         length($5::jsonb->>'ciphertext') BETWEEN 24 AND 90000 AS ciphertext_length_ok,
         length($5::jsonb->>'keyId') BETWEEN 1 AND 64 AS key_id_length_ok,
         ($6::timestamptz IS NULL OR $6::timestamptz IS NOT NULL) AS expiry_bound`,
      values,
    );
    const checks = probe.rows[0];
    const failedFields = checks ? ([
      ["object", checks.object_ok],
      ["required_fields", checks.required_fields_ok],
      ["version", checks.version_ok],
      ["algorithm", checks.algorithm_ok],
      ["aadVersion", checks.aad_version_ok],
      ["iv_length", checks.iv_length_ok],
      ["ciphertext_length", checks.ciphertext_length_ok],
      ["keyId_length", checks.key_id_length_ok],
    ] as const).filter(([, passed]) => passed !== true).map(([field]) => field)
      : ["database_preflight_no_row"];
    if (failedFields.length) {
      const error = new Error("CREDENTIAL_ENVELOPE_DATABASE_BINDING_MISMATCH") as Error & {
        name: string;
        envelopeValidationFailures: string[];
      };
      error.name = "CredentialEnvelopeDatabaseBindingError";
      error.envelopeValidationFailures = failedFields;
      throw error;
    }

    await this.connection.query(
      `INSERT INTO ai_business_director.integration_credential_envelopes
        (tenant_id,integration_id,provider,purpose,envelope,expires_at,updated_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6::timestamptz,now())
       ON CONFLICT (tenant_id,integration_id,provider,purpose)
       DO UPDATE SET envelope=EXCLUDED.envelope, expires_at=EXCLUDED.expires_at, updated_at=now()`,
      values,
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
