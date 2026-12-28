import { describe, expect, it, vi } from "vitest";
import type { SqlConnection, SqlQueryResult } from "./sql";
import { PostgresCredentialEnvelopeStore } from "./credential-envelopes";

const validChecks = {
  is_object: "true",
  has_required_fields: "true",
  version_valid: "true",
  algorithm_valid: "true",
  aad_version_valid: "true",
  iv_length_valid: "true",
  ciphertext_length_valid: "true",
  key_id_length_valid: "true",
};

function makeConnection(rows: Record<string, unknown>[]) {
  const query = vi.fn(async <Row = Record<string, unknown>>(
    _sql: string,
    _values?: readonly unknown[],
  ): Promise<SqlQueryResult<Row>> => ({
    rows: rows as Row[],
    rowCount: rows.length,
  }));
  const connection = { query, release: vi.fn() } as unknown as SqlConnection;
  return { connection, query };
}

const input = {
  tenantId: "00000000-0000-0000-0000-000000000001" as never,
  integrationId: "00000000-0000-0000-0000-000000000002" as never,
  provider: "gigachat",
  purpose: "provider_api_key" as const,
  envelope: {
    version: 1 as const,
    algorithm: "A256GCM" as const,
    aadVersion: 1 as const,
    keyId: "test-key",
    iv: "AAAAAAAAAAAAAAAA",
    ciphertext: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  },
};

describe("PostgresCredentialEnvelopeStore preflight", () => {
  it("accepts PostgreSQL boolean text returned by the portable SQL adapter", async () => {
    const { connection, query } = makeConnection([validChecks, { inserted: true }]);
    await new PostgresCredentialEnvelopeStore(connection).put(input);
    expect(query).toHaveBeenCalledTimes(2);
    expect(String(query.mock.calls[0]?.[0])).toContain("::text AS is_object");
    expect(query.mock.calls[1]?.[0]).toContain("INSERT INTO ai_business_director.integration_credential_envelopes");
  });

  it("continues to accept native boolean results from compatible adapters", async () => {
    const nativeChecks = Object.fromEntries(
      Object.entries(validChecks).map(([key]) => [key, true]),
    );
    const { connection, query } = makeConnection([nativeChecks, { inserted: true }]);
    await new PostgresCredentialEnvelopeStore(connection).put(input);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("reports only the failed field when PostgreSQL rejects a preflight condition", async () => {
    const { connection, query } = makeConnection([
      { ...validChecks, iv_length_valid: "false" },
    ]);
    await expect(new PostgresCredentialEnvelopeStore(connection).put(input))
      .rejects.toMatchObject({
        name: "CredentialEnvelopeValidationError",
        envelopeValidationFailures: ["iv_length"],
      });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("fails explicitly if the preflight query unexpectedly returns no row", async () => {
    const { connection } = makeConnection([]);
    await expect(new PostgresCredentialEnvelopeStore(connection).put(input))
      .rejects.toMatchObject({ name: "CredentialEnvelopeValidationResultError" });
  });
});
