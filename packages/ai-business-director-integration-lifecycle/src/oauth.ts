import type { IntegrationId, TenantId } from "../../ai-business-director-core/src/contracts";
import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { IntegrationLifecycleRecord } from "./lifecycle";

export interface OAuthProviderConfiguration {
  provider: string;
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  /** Exact redirect URI allow-list owned by trusted server configuration. */
  allowedRedirectUris: readonly string[];
  /** When supplied, callback issuer must match exactly. */
  expectedIssuer?: string;
}

export interface OAuthAuthorizationSession {
  stateHash: string;
  tenantId: TenantId;
  integrationId: IntegrationId;
  provider: string;
  clientId: string;
  expectedIssuer?: string;
  ownerId: string;
  redirectUri: string;
  requestedScopes: readonly string[];
  pkceVerifierReference: string;
  createdAt: string;
  expiresAt: string;
}

export interface OAuthAuthorizationSessionStore {
  /** Persist state hash only. Must reject duplicate hashes. */
  create(session: OAuthAuthorizationSession): Promise<void>;
  /** Atomically return and consume one unexpired session; never return it twice. */
  consume(input: { stateHash: string; provider: string; now: string }): Promise<OAuthAuthorizationSession | null>;
}

export interface OAuthTokenSet {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  grantedScopes: readonly string[];
  expiresAt?: string;
}

export interface OAuthSecretVault {
  /** Store verifier encrypted and return an opaque reference; never return the verifier reference to browser code. */
  storePkceVerifier(input: { tenantId: TenantId; integrationId: IntegrationId; verifier: string; expiresAt: string }): Promise<string>;
  withPkceVerifier<T>(reference: string, callback: (verifier: string) => Promise<T>): Promise<T>;
  deleteTemporary(reference: string): Promise<void>;
  /** Persist tokens encrypted and bind them to exactly one tenant + integration. */
  storeTokens(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; tokens: OAuthTokenSet }): Promise<void>;
}

export interface OAuthCryptoPort {
  randomBase64Url(byteLength: number): Promise<string>;
  sha256Base64Url(value: string): Promise<string>;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/g, "").split("+").join("-").split("/").join("_");
}

/** Production Web Crypto implementation; requires a secure runtime crypto provider. */
export class WebCryptoOAuthCrypto implements OAuthCryptoPort {
  async randomBase64Url(byteLength: number): Promise<string> {
    if (!Number.isInteger(byteLength) || byteLength < 16 || byteLength > 128 ||
        !globalThis.crypto?.getRandomValues) {
      throw new OAuthProtocolError("invalid_configuration", "A cryptographically secure random source is required.");
    }
    const bytes = new Uint8Array(byteLength);
    globalThis.crypto.getRandomValues(bytes);
    return encodeBase64Url(bytes);
  }

  async sha256Base64Url(value: string): Promise<string> {
    if (!globalThis.crypto?.subtle) {
      throw new OAuthProtocolError("invalid_configuration", "Web Crypto SHA-256 is unavailable in this runtime.");
    }
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return encodeBase64Url(new Uint8Array(digest));
  }
}

export interface OAuthCodeExchanger {
  exchange(input: {
    provider: string;
    clientId: string;
    redirectUri: string;
    code: string;
    codeVerifier: string;
  }): Promise<OAuthTokenSet>;
}

export interface OAuthAuthorizationStart {
  authorizationUrl: string;
  expiresAt: string;
  provider: string;
  integrationId: IntegrationId;
  requestedScopes: readonly string[];
}

export interface OAuthConnectedGrant {
  tenantId: TenantId;
  integrationId: IntegrationId;
  provider: string;
  grantedScopes: readonly string[];
  credentialExpiresAt?: string;
}

export type OAuthProtocolErrorCode =
  | "not_owner" | "invalid_configuration" | "lifecycle_not_approved"
  | "invalid_state" | "callback_mismatch" | "authorization_denied"
  | "scope_mismatch" | "invalid_token_response";

export class OAuthProtocolError extends Error {
  constructor(readonly code: OAuthProtocolErrorCode, message: string) {
    super(message);
    this.name = "OAuthProtocolError";
  }
}

function validUtc(value: string): boolean {
  return Number.isFinite(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(value);
}
function exactUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}
function requireOwner(ctx: TenantContext): string {
  if (ctx.actor.type !== "owner" || !ctx.actor.id?.trim()) {
    throw new OAuthProtocolError("not_owner", "Only an authenticated tenant owner may initiate provider authorization.");
  }
  return ctx.actor.id;
}
function validateConfiguration(config: OAuthProviderConfiguration): void {
  let authorization: URL;
  let redirect: URL;
  try {
    authorization = new URL(config.authorizationEndpoint);
    redirect = new URL(config.redirectUri);
  } catch {
    throw new OAuthProtocolError("invalid_configuration", "OAuth endpoints and redirect URI must be valid absolute URLs.");
  }
  if (authorization.protocol !== "https:" || redirect.protocol !== "https:" ||
      !config.provider.trim() || !config.clientId.trim() ||
      !config.allowedRedirectUris.includes(config.redirectUri) ||
      config.allowedRedirectUris.some((uri) => {
        try { return new URL(uri).protocol !== "https:"; } catch { return true; }
      })) {
    throw new OAuthProtocolError("invalid_configuration", "OAuth requires HTTPS endpoints and an exact server-approved redirect URI.");
  }
  if (config.expectedIssuer) {
    try {
      if (new URL(config.expectedIssuer).protocol !== "https:") throw new Error("issuer");
    } catch {
      throw new OAuthProtocolError("invalid_configuration", "Expected OAuth issuer must be an HTTPS URL.");
    }
  }
}

/**
 * OAuth 2.0 authorization-code + PKCE broker. It does not implement a provider
 * API, refresh tokens, or provider-side revocation. State storage must be
 * atomic/single-use; verifier and tokens must be encrypted by the vault.
 */
export class OAuthAuthorizationBroker {
  constructor(private readonly dependencies: {
    sessions: OAuthAuthorizationSessionStore;
    secrets: OAuthSecretVault;
    crypto: OAuthCryptoPort;
    exchanger: OAuthCodeExchanger;
  }) {}

  async begin(input: {
    ctx: TenantContext;
    lifecycle: IntegrationLifecycleRecord;
    configuration: OAuthProviderConfiguration;
  }): Promise<OAuthAuthorizationStart> {
    const ownerId = requireOwner(input.ctx);
    const { ctx, lifecycle, configuration } = input;
    validateConfiguration(configuration);
    if (!validUtc(ctx.now) || lifecycle.tenantId !== ctx.tenantId ||
        lifecycle.state !== "authorization_pending" || lifecycle.provider !== configuration.provider ||
        lifecycle.integrationId.trim() === "" || lifecycle.ownerApprovedAt === undefined ||
        lifecycle.requestedScopes.length === 0 ||
        lifecycle.requestedScopes.some((scope) => !lifecycle.grantedScopes.includes(scope)) ||
        lifecycle.grantedScopes.length !== lifecycle.requestedScopes.length) {
      throw new OAuthProtocolError("lifecycle_not_approved", "OAuth can start only for this tenant's owner-approved pending integration and exact scope set.");
    }
    const state = await this.dependencies.crypto.randomBase64Url(32);
    const verifier = await this.dependencies.crypto.randomBase64Url(32);
    if (!/^[A-Za-z0-9_-]{43,}$/.test(state) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
      throw new OAuthProtocolError("invalid_configuration", "Cryptographic provider returned insufficient OAuth entropy.");
    }
    const stateHash = await this.dependencies.crypto.sha256Base64Url(state);
    const challenge = await this.dependencies.crypto.sha256Base64Url(verifier);
    if (!/^[A-Za-z0-9_-]{43}$/.test(stateHash) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
      throw new OAuthProtocolError("invalid_configuration", "Cryptographic provider returned an invalid SHA-256 digest.");
    }
    const expiresAt = new Date(Date.parse(ctx.now) + 10 * 60 * 1000).toISOString();
    const verifierReference = await this.dependencies.secrets.storePkceVerifier({
      tenantId: ctx.tenantId, integrationId: lifecycle.integrationId, verifier, expiresAt,
    });
    try {
      await this.dependencies.sessions.create({
        stateHash, tenantId: ctx.tenantId, integrationId: lifecycle.integrationId,
        provider: configuration.provider, clientId: configuration.clientId,
        ...(configuration.expectedIssuer ? { expectedIssuer: configuration.expectedIssuer } : {}),
        ownerId, redirectUri: configuration.redirectUri,
        requestedScopes: exactUnique(lifecycle.requestedScopes),
        pkceVerifierReference: verifierReference, createdAt: ctx.now, expiresAt,
      });
    } catch (error) {
      await this.dependencies.secrets.deleteTemporary(verifierReference);
      throw error;
    }
    const url = new URL(configuration.authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", configuration.clientId);
    url.searchParams.set("redirect_uri", configuration.redirectUri);
    url.searchParams.set("scope", exactUnique(lifecycle.requestedScopes).join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { authorizationUrl: url.toString(), expiresAt, provider: configuration.provider, integrationId: lifecycle.integrationId, requestedScopes: exactUnique(lifecycle.requestedScopes) };
  }

  async complete(input: {
    provider: string;
    state: string;
    code: string;
    issuer?: string;
    now: string;
    configuration: OAuthProviderConfiguration;
  }): Promise<OAuthConnectedGrant> {
    validateConfiguration(input.configuration);
    if (input.provider !== input.configuration.provider || !/^[A-Za-z0-9_-]{43,}$/.test(input.state) ||
        !input.code.trim() || input.code.length > 4096 || /[\r\n]/.test(input.code) || !validUtc(input.now)) {
      throw new OAuthProtocolError("callback_mismatch", "OAuth callback does not match the configured provider or has invalid parameters.");
    }
    if (input.configuration.expectedIssuer && input.issuer !== input.configuration.expectedIssuer) {
      throw new OAuthProtocolError("callback_mismatch", "OAuth issuer does not match the configured provider.");
    }
    const stateHash = await this.dependencies.crypto.sha256Base64Url(input.state);
    const session = await this.dependencies.sessions.consume({ stateHash, provider: input.provider, now: input.now });
    if (!session || session.provider !== input.provider || session.clientId !== input.configuration.clientId ||
        session.expectedIssuer !== input.configuration.expectedIssuer || session.redirectUri !== input.configuration.redirectUri ||
        session.expiresAt <= input.now) {
      throw new OAuthProtocolError("invalid_state", "OAuth state is unknown, expired, already used, or bound to another provider.");
    }
    let tokens: OAuthTokenSet;
    try {
      tokens = await this.dependencies.secrets.withPkceVerifier(session.pkceVerifierReference, (codeVerifier) =>
        this.dependencies.exchanger.exchange({
          provider: session.provider, clientId: session.clientId,
          redirectUri: session.redirectUri, code: input.code, codeVerifier,
        }),
      );
    } catch {
      await this.dependencies.secrets.deleteTemporary(session.pkceVerifierReference);
      throw new OAuthProtocolError("invalid_token_response", "Provider authorization-code exchange failed; raw provider errors were suppressed.");
    }
    await this.dependencies.secrets.deleteTemporary(session.pkceVerifierReference);
    const scopes = exactUnique(tokens.grantedScopes);
    if (!tokens.accessToken || !tokens.tokenType || scopes.length !== tokens.grantedScopes.length ||
        scopes.length !== session.requestedScopes.length || session.requestedScopes.some((scope) => !scopes.includes(scope))) {
      throw new OAuthProtocolError("scope_mismatch", "Token response did not grant exactly the owner-approved scopes; credentials were not stored.");
    }
    if (tokens.expiresAt && (!validUtc(tokens.expiresAt) || Date.parse(tokens.expiresAt) <= Date.parse(input.now))) {
      throw new OAuthProtocolError("invalid_token_response", "Provider returned an invalid or expired token lifetime.");
    }
    await this.dependencies.secrets.storeTokens({
      tenantId: session.tenantId, integrationId: session.integrationId,
      provider: session.provider, tokens,
    });
    return {
      tenantId: session.tenantId, integrationId: session.integrationId,
      provider: session.provider, grantedScopes: scopes,
      ...(tokens.expiresAt ? { credentialExpiresAt: tokens.expiresAt } : {}),
    };
  }
}
