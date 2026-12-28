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
    // Validate the envelope shape locally before attempting persistence. The
    // database CHECK constraint remains the authoritative final guard. Avoid
    // a duplicate SQL preflight: driver-specific row metadata must not decide
    // whether an otherwise valid encrypted envelope can be stored.
    const parsedEnvelope: unknown = JSON.parse(serializedEnvelope);
    const isObject = parsedEnvelope !== null && typeof parsedEnvelope === "object" && !Array.isArray(parsedEnvelope);
    const envelope = isObject ? parsedEnvelope as Record<string, unknown> : {};
    const failedFields = ([
      ["object", isObject],
      ["required_fields", ["version", "algorithm", "aadVersion", "keyId", "iv", "ciphertext"]
        .every(field => Object.prototype.hasOwnProperty.call(envelope, field))],
      ["version", envelope.version === 1],
      ["algorithm", envelope.algorithm === "A256GCM"],
      ["aadVersion", envelope.aadVersion === 1],
      ["iv_length", typeof envelope.iv === "string" && envelope.iv.length >= 16 && envelope.iv.length <= 32],
      ["ciphertext_length", typeof envelope.ciphertext === "string" && envelope.ciphertext.length >= 24 && envelope.ciphertext.length <= 90000],
      ["keyId_length", typeof envelope.keyId === "string" && envelope.keyId.length >= 1 && envelope.keyId.length <= 64],
    ] as const).filter(([, valid]) => !valid).map(([field]) => field);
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
