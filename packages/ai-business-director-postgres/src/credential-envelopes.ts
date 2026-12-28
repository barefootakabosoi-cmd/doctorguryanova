import type { IntegrationId, TenantId } from "../../ai-business-director-core/src/contracts";
import type {
  CredentialEnvelopeStore, EncryptedCredentialEnvelope,
} from "../../ai-business-director-integration-lifecycle/src/credential-vault";
import type { SqlConnection } from "./sql";

type Row = Record<string, unknown>;

function parseEnvelope(value: unknown): EncryptedCredentialEnvelope {
  const parsed = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!parsed || typeof parsed !== "object") throw new Error("Database returned an invalid credential envelope.");
  const item = parsed as Record<string, unknown>;
  if (item.version !== 1 || item.algorithm !== "A256GCM" || item.aadVersion !== 1 ||
      typeof item.keyId !== "string" || typeof item.iv !== "string" ||
      typeof item.ciphertext !== "string") {
    throw new Error("Database returned an unsupported credential envelope.");
  }
  return {
    version: 1, algorithm: "A256GCM", aadVersion: 1,
    keyId: item.keyId, iv: item.iv, ciphertext: item.ciphertext,
  };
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
    const serializedEnvelope = JSON.stringify(input.envelope);
    // Evaluate the exact serialized value against the database CHECK contract
    // before INSERT. Return only failed field names; never log envelope values.
    const validation = await this.connection.query<Record<string, unknown>>(
      `SELECT
         (jsonb_typeof($1::jsonb) = 'object')::text AS is_object,
         (($1::jsonb ?& ARRAY['version','algorithm','aadVersion','keyId','iv','ciphertext']))::text AS has_required_fields,
         (($1::jsonb->>'version') = '1')::text AS version_valid,
         (($1::jsonb->>'algorithm') = 'A256GCM')::text AS algorithm_valid,
         (($1::jsonb->>'aadVersion') = '1')::text AS aad_version_valid,
         (length($1::jsonb->>'iv') BETWEEN 16 AND 32)::text AS iv_length_valid,
         (length($1::jsonb->>'ciphertext') BETWEEN 24 AND 90000)::text AS ciphertext_length_valid,
         (length($1::jsonb->>'keyId') BETWEEN 1 AND 64)::text AS key_id_length_valid`,
      [serializedEnvelope],
    );
    // Cast SQL booleans to text so the contract is stable across PostgreSQL
    // drivers/type parsers (boolean, "t"/"f", etc.). Keep native true accepted
    // for compatibility with existing SqlConnection implementations.
    const checks = validation.rows[0];
    if (!checks) {
      const error = new Error("CREDENTIAL_ENVELOPE_VALIDATION_RESULT_MISSING");
      error.name = "CredentialEnvelopeValidationResultError";
      throw error;
    }
    const failedFields = ([
      ["is_object", "object"],
      ["has_required_fields", "required_fields"],
      ["version_valid", "version"],
      ["algorithm_valid", "algorithm"],
      ["aad_version_valid", "aadVersion"],
      ["iv_length_valid", "iv_length"],
      ["ciphertext_length_valid", "ciphertext_length"],
      ["key_id_length_valid", "keyId_length"],
    ] as const).filter(([column]) => checks[column] !== true && checks[column] !== "true").map(([, field]) => field);
    if (failedFields.length) {
      const error = new Error("CREDENTIAL_ENVELOPE_VALIDATION_FAILED") as Error & { envelopeValidationFailures: string[] };
      error.name = "CredentialEnvelopeValidationError";
      error.envelopeValidationFailures = failedFields;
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
