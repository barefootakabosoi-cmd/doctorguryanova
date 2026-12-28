import { describe, expect, it, vi } from "vitest";
import type { SqlConnection, SqlQueryResult } from "./sql";
import { PostgresCredentialEnvelopeStore } from "./credential-envelopes";

function makeConnection() {
  const query = vi.fn(async <Row = Record<string, unknown>>(
    _sql: string,
    _values?: readonly unknown[],
  ): Promise<SqlQueryResult<Row>> => ({
    rows: [{ inserted: true }] as Row[],
    rowCount: 1,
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

describe("PostgresCredentialEnvelopeStore validation", () => {
  it("inserts a structurally valid envelope without a driver-dependent preflight query", async () => {
    const { connection, query } = makeConnection();
    await new PostgresCredentialEnvelopeStore(connection).put(input);
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0]?.[0])).toContain(
      "INSERT INTO ai_business_director.integration_credential_envelopes",
    );
    expect(query.mock.calls[0]?.[1]?.[4]).toBe(JSON.stringify(input.envelope));
  });

  it("rejects invalid fields locally and does not issue an INSERT", async () => {
    const { connection, query } = makeConnection();
    await expect(new PostgresCredentialEnvelopeStore(connection).put({
      ...input,
      envelope: { ...input.envelope, iv: "short" },
    })).rejects.toMatchObject({
      name: "CredentialEnvelopeValidationError",
      envelopeValidationFailures: ["iv_length"],
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects a non-object envelope without throwing while inspecting fields", async () => {
    const { connection, query } = makeConnection();
    await expect(new PostgresCredentialEnvelopeStore(connection).put({
      ...input,
      envelope: null as never,
    })).rejects.toMatchObject({
      name: "CredentialEnvelopeValidationError",
      envelopeValidationFailures: expect.arrayContaining(["object", "required_fields"]),
    });
    expect(query).not.toHaveBeenCalled();
  });
});
