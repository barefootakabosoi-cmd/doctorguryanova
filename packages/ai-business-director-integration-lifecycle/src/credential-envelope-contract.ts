/**
 * Canonical, shared contract for encrypted integration credentials.
 *
 * Keep this contract aligned with the database CHECK constraint. The
 * application validates before persistence; PostgreSQL remains authoritative.
 * This module never handles plaintext credentials or encryption keys.
 */
export interface EncryptedCredentialEnvelope {
  version: 1;
  algorithm: "A256GCM";
  keyId: string;
  iv: string;
  ciphertext: string;
  aadVersion: 1;
}

export type CredentialEnvelopeValidationFailure =
  | "object" | "version" | "algorithm" | "aadVersion"
  | "keyId_format" | "iv_base64" | "iv_length"
  | "ciphertext_base64" | "ciphertext_length";

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function decodedBase64Length(value: string): number {
  if (!BASE64.test(value)) return -1;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}

/**
 * Validates both the cryptographic representation and the exact JSON shape
 * accepted by migration 015 / integration_credential_envelopes_envelope_check.
 * Only field names are returned; never include values in diagnostics.
 */
export function validateCredentialEnvelope(value: unknown): CredentialEnvelopeValidationFailure[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["object"];
  const item = value as Record<string, unknown>;
  const failures: CredentialEnvelopeValidationFailure[] = [];
  if (item.version !== 1) failures.push("version");
  if (item.algorithm !== "A256GCM") failures.push("algorithm");
  if (item.aadVersion !== 1) failures.push("aadVersion");
  if (typeof item.keyId !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(item.keyId)) failures.push("keyId_format");
  if (typeof item.iv !== "string" || !BASE64.test(item.iv)) failures.push("iv_base64");
  else if (item.iv.length !== 16 || decodedBase64Length(item.iv) !== 12) failures.push("iv_length");
  if (typeof item.ciphertext !== "string" || !BASE64.test(item.ciphertext)) failures.push("ciphertext_base64");
  else {
    const decodedLength = decodedBase64Length(item.ciphertext);
    if (item.ciphertext.length < 24 || item.ciphertext.length > 90000 || decodedLength < 16 || decodedLength > 67500) {
      failures.push("ciphertext_length");
    }
  }
  return failures;
}

export function assertCredentialEnvelope(value: unknown): asserts value is EncryptedCredentialEnvelope {
  const failures = validateCredentialEnvelope(value);
  if (failures.length) {
    const error = new Error("CREDENTIAL_ENVELOPE_VALIDATION_FAILED") as Error & {
      envelopeValidationFailures: CredentialEnvelopeValidationFailure[];
    };
    error.name = "CredentialEnvelopeValidationError";
    error.envelopeValidationFailures = failures;
    throw error;
  }
}

export function serializeCredentialEnvelope(value: unknown): string {
  assertCredentialEnvelope(value);
  return JSON.stringify(value);
}
