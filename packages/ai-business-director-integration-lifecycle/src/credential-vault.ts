/**
 * Application-level AES-256-GCM envelope encryption for provider credentials.
 *
 * The host supplies a 32-byte KEK from a secret manager/KMS-backed environment
 * variable. This module deliberately does not persist data: the host must store
 * only the returned envelope in a tenant-scoped repository. Never pass the KEK
 * or plaintext credential to browser code or audit logging.
 */
import type { IntegrationId, TenantId } from "../../ai-business-director-core/src/contracts";
import { assertCredentialEnvelope } from "./credential-envelope-contract";
import type { EncryptedCredentialEnvelope } from "./credential-envelope-contract";
export type { EncryptedCredentialEnvelope } from "./credential-envelope-contract";
import type { OAuthSecretVault, OAuthTokenSet } from "./oauth";

export interface OAuthClientCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  scopes?: readonly string[];
}

function validateOAuthClientCredentials(value: unknown): OAuthClientCredentials {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Stored OAuth client credentials are invalid.");
  const credentials = value as Record<string, unknown>;
  if (typeof credentials.clientId !== "string" || !credentials.clientId.trim() || credentials.clientId.length > 2048 ||
      typeof credentials.clientSecret !== "string" || !credentials.clientSecret.trim() || credentials.clientSecret.length > 8192 ||
      typeof credentials.refreshToken !== "string" || !credentials.refreshToken.trim() || credentials.refreshToken.length > 8192 ||
      (credentials.scopes !== undefined && (!Array.isArray(credentials.scopes) || credentials.scopes.some(scope => typeof scope !== "string")))) {
    throw new Error("OAuth client credentials are incomplete or invalid.");
  }
  return {
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    refreshToken: credentials.refreshToken,
    ...(Array.isArray(credentials.scopes) ? { scopes: credentials.scopes as string[] } : {}),
  };
}

export interface CredentialEnvelopeStore {
  put(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    purpose: "oauth_tokens" | "oauth_client_credentials" | "pkce_verifier" | "provider_api_key";
    envelope: EncryptedCredentialEnvelope;
    expiresAt?: string;
  }): Promise<void>;
  get(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    purpose: "oauth_tokens" | "oauth_client_credentials" | "pkce_verifier" | "provider_api_key";
  }): Promise<EncryptedCredentialEnvelope | null>;
  delete(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    purpose: "oauth_tokens" | "oauth_client_credentials" | "pkce_verifier" | "provider_api_key";
  }): Promise<void>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
type CredentialPurpose = "oauth_tokens" | "oauth_client_credentials" | "pkce_verifier" | "provider_api_key";

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return Uint8Array.from(bytes).buffer as ArrayBuffer;
}

function aad(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: CredentialPurpose }): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(["ai-bd-credential-v1", input.tenantId, input.integrationId, input.provider, input.purpose].join(":")) as Uint8Array<ArrayBuffer>;
}
function assertIdentity(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string }): void {
  if (!input.tenantId || !input.integrationId || !/^[a-z0-9._-]{2,64}$/i.test(input.provider)) {
    throw new Error("Invalid credential identity.");
  }
}

/** AES-GCM vault adapter. Store implementation must enforce tenant RLS. */
export class AesGcmCredentialVault {
  private keyPromise: Promise<CryptoKey>;

  constructor(
    private readonly store: CredentialEnvelopeStore,
    private readonly configuration: { keyId: string; keyBase64: string },
  ) {
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(configuration.keyId)) throw new Error("Invalid credential key identifier.");
    this.keyPromise = this.importKey(configuration.keyBase64);
  }

  private async importKey(encoded: string): Promise<CryptoKey> {
    let raw: Uint8Array;
    try { raw = base64ToBytes(encoded); } catch { throw new Error("Credential encryption key is not valid base64."); }
    if (raw.byteLength !== 32) throw new Error("Credential encryption key must contain exactly 32 bytes.");
    return crypto.subtle.importKey("raw", toArrayBuffer(raw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  }

  private async encrypt(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: CredentialPurpose;
  }, plaintext: string): Promise<EncryptedCredentialEnvelope> {
    assertIdentity(input);
    if (!plaintext || plaintext.length > 32_768) throw new Error("Credential payload is empty or too large.");
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad(input)), tagLength: 128 },
      await this.keyPromise,
      new TextEncoder().encode(plaintext),
    );
    const envelope = {
      version: 1 as const,
      algorithm: "A256GCM" as const,
      keyId: this.configuration.keyId,
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(encrypted)),
      aadVersion: 1 as const,
    };
    // Validate the exact persisted representation at the encryption boundary.
    assertCredentialEnvelope(envelope);
    return envelope;
  }

  private async decrypt(
    input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: CredentialPurpose },
    envelope: EncryptedCredentialEnvelope,
  ): Promise<string> {
    assertIdentity(input);
    assertCredentialEnvelope(envelope);
    if (envelope.keyId !== this.configuration.keyId) throw new Error("Unsupported credential envelope or key version.");
    try {
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: toArrayBuffer(base64ToBytes(envelope.iv)), additionalData: toArrayBuffer(aad(input)), tagLength: 128 },
        await this.keyPromise,
        toArrayBuffer(base64ToBytes(envelope.ciphertext)),
      );
      return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
    } catch {
      throw new Error("Credential decryption failed; identity, integrity, or key mismatch.");
    }
  }

  async storePkceVerifier(input: { tenantId: TenantId; integrationId: IntegrationId; verifier: string; expiresAt: string }): Promise<string> {
    const provider = "oauth";
    const envelope = await this.encrypt({ ...input, provider, purpose: "pkce_verifier" }, input.verifier);
    await this.store.put({ tenantId: input.tenantId, integrationId: input.integrationId, provider, purpose: "pkce_verifier", envelope, expiresAt: input.expiresAt });
    return [input.tenantId, input.integrationId, provider].join(".");
  }

  async withPkceVerifier<T>(reference: string, callback: (verifier: string) => Promise<T>): Promise<T> {
    const parts = reference.split(".");
    if (parts.length !== 3) throw new Error("Invalid temporary credential reference.");
    const [tenantId, integrationId, provider] = parts;
    const identity: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: CredentialPurpose } = { tenantId: tenantId as TenantId, integrationId: integrationId as IntegrationId, provider, purpose: "pkce_verifier" };
    const envelope = await this.store.get(identity);
    if (!envelope) throw new Error("Temporary verifier not found.");
    const verifier = await this.decrypt(identity, envelope);
    return callback(verifier);
  }

  async deleteTemporary(reference: string): Promise<void> {
    const parts = reference.split(".");
    if (parts.length !== 3) throw new Error("Invalid temporary credential reference.");
    const [tenantId, integrationId, provider] = parts;
    await this.store.delete({ tenantId: tenantId as TenantId, integrationId: integrationId as IntegrationId, provider, purpose: "pkce_verifier" as const });
  }


  /** Store a provider API key as an encrypted tenant-scoped envelope. */
  async storeApiKey(
    input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; apiKey: string },
    onStage?: (stage: "credential_encrypt" | "credential_envelope_write") => void,
  ): Promise<void> {
    onStage?.("credential_encrypt");
    const envelope = await this.encrypt({ ...input, purpose: "provider_api_key" }, input.apiKey);
    onStage?.("credential_envelope_write");
    await this.store.put({ tenantId: input.tenantId, integrationId: input.integrationId, provider: input.provider, purpose: "provider_api_key", envelope });
  }

  /** Plaintext exists only for the duration of this server-side callback. */
  async withApiKey<T>(
    input: {
      tenantId: TenantId; integrationId: IntegrationId; provider: string;
      callback: (apiKey: string) => Promise<T>;
    },
    onStage?: (stage: "credential_envelope_read" | "credential_decrypt" | "provider_api_check") => void,
  ): Promise<T> {
    const identity: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: CredentialPurpose } = {
      tenantId: input.tenantId, integrationId: input.integrationId, provider: input.provider, purpose: "provider_api_key",
    };
    onStage?.("credential_envelope_read");
    const envelope = await this.store.get(identity);
    if (!envelope) throw new Error("Provider credentials are not connected.");
    onStage?.("credential_decrypt");
    const apiKey = await this.decrypt(identity, envelope);
    onStage?.("provider_api_check");
    return input.callback(apiKey);
  }

  async deleteApiKey(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string }): Promise<void> {
    await this.store.delete({ ...input, purpose: "provider_api_key" });
  }

  /** Store OAuth application credentials separately from issued access/refresh tokens. */
  async storeOAuthClientCredentials(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string; credentials: OAuthClientCredentials;
  }): Promise<void> {
    const credentials = validateOAuthClientCredentials(input.credentials);
    const envelope = await this.encrypt({ ...input, purpose: "oauth_client_credentials" }, JSON.stringify(credentials));
    await this.store.put({
      tenantId: input.tenantId, integrationId: input.integrationId, provider: input.provider,
      purpose: "oauth_client_credentials", envelope,
    });
  }

  /** Decrypt OAuth application credentials only inside a server-side callback. */
  async withOAuthClientCredentials<T>(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
    callback: (credentials: OAuthClientCredentials) => Promise<T>;
  }): Promise<T> {
    const identity = {
      tenantId: input.tenantId, integrationId: input.integrationId,
      provider: input.provider, purpose: "oauth_client_credentials" as const,
    };
    const envelope = await this.store.get(identity);
    if (!envelope) throw new Error("OAuth client credentials are not connected.");
    const raw = await this.decrypt(identity, envelope);
    let parsed: unknown;
    try { parsed = JSON.parse(raw) as unknown; } catch { throw new Error("Stored OAuth client credentials are invalid."); }
    return input.callback(validateOAuthClientCredentials(parsed));
  }

  async deleteOAuthClientCredentials(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
  }): Promise<void> {
    await this.store.delete({ ...input, purpose: "oauth_client_credentials" });
  }

  async storeTokens(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; tokens: OAuthTokenSet }): Promise<void> {
    const envelope = await this.encrypt({ ...input, purpose: "oauth_tokens" }, JSON.stringify(input.tokens));
    await this.store.put({ tenantId: input.tenantId, integrationId: input.integrationId, provider: input.provider, purpose: "oauth_tokens", envelope });
  }

  async withTokens<T>(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
    callback: (tokens: OAuthTokenSet) => Promise<T>;
  }): Promise<T> {
    const identity: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: CredentialPurpose } = { tenantId: input.tenantId, integrationId: input.integrationId, provider: input.provider, purpose: "oauth_tokens" };
    const envelope = await this.store.get(identity);
    if (!envelope) throw new Error("Provider credentials are not connected.");
    const raw = await this.decrypt(identity, envelope);
    let tokens: OAuthTokenSet;
    try { tokens = JSON.parse(raw) as OAuthTokenSet; } catch { throw new Error("Stored provider credentials are invalid."); }
    if (!tokens || typeof tokens.accessToken !== "string" || !tokens.accessToken || !Array.isArray(tokens.grantedScopes)) {
      throw new Error("Stored provider credentials are invalid.");
    }
    return input.callback(tokens);
  }
}
