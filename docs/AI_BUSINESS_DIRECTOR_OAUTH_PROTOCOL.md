# AI Business Director — OAuth authorization protocol

## Implemented protocol boundary

The integration-lifecycle package now contains an authorization-code OAuth broker with PKCE S256 and a Web Crypto implementation for cryptographic entropy and SHA-256. It is provider-agnostic and uses ports for single-use state persistence, encrypted temporary-secret storage, token storage and provider-specific code exchange.

### Start authorization

1. The caller must provide a trusted tenant context for an authenticated owner.
2. The lifecycle record must belong to that tenant and integration, be in `authorization_pending`, and contain an explicit owner-approved scope set.
3. Server configuration must provide an HTTPS authorization endpoint, client ID and an exact HTTPS redirect URI allow-listed by trusted configuration.
4. The broker generates high-entropy state and PKCE verifier values using an injected cryptographic provider.
5. Only SHA-256(state) is persisted. The PKCE verifier is stored through an encrypted vault and referenced by an opaque reference.
6. The authorization URL uses `response_type=code`, exact redirect URI, approved scopes and `code_challenge_method=S256`.
7. The session binds tenant, integration, provider, client ID, expected issuer, owner ID, redirect URI, exact scopes and a ten-minute expiry.

### Complete callback

1. The callback must use the same provider configuration, client ID, expected issuer and redirect URI.
2. The state hash is consumed atomically and at most once. The session store must reject expired, unknown, wrong-provider and replayed state values.
3. The authorization code is exchanged only inside the PKCE-verifier vault callback.
4. Provider exchange errors are replaced with safe generic errors; raw provider messages and codes must not be logged.
5. Returned scopes must exactly equal the approved scopes, including duplicate detection. Tokens are not stored when scopes differ.
6. The token set is written only through the tenant + integration-bound encrypted vault. The temporary PKCE verifier is erased after the exchange attempt.
7. The broker returns only a non-secret grant summary (tenant, integration, provider, scopes and expiry). It never returns access or refresh tokens.

## Required infrastructure contracts

- `OAuthAuthorizationSessionStore.create` must persist a state hash, not raw state.
- `OAuthAuthorizationSessionStore.consume` must be a single atomic consume operation, not a read followed by a separate delete.
- `OAuthSecretVault` must encrypt verifier and token material at rest, bind it to tenant and integration, enforce expiry, and prevent cross-tenant references.
- `OAuthCryptoPort` must use a cryptographically secure random source and SHA-256 with base64url encoding. Test doubles are not production implementations.
- `OAuthCodeExchanger` must be a vetted provider-specific adapter using official endpoints and must validate the token endpoint response.
- Callback handling must not trust a tenant ID, owner ID, provider name, redirect URI, or scope list supplied by browser query parameters; these are derived from the consumed server-side session and trusted provider configuration.

## Explicit non-goals / not yet implemented

- No PostgreSQL session store, encrypted credential vault, OAuth callback route or provider code exchanger is included yet. The included Web Crypto primitive is production-capable but still requires runtime deployment validation.
- No actual OAuth provider is marked live in the connector catalog. Every provider remains `catalog_only`.
- No token refresh, provider-side token revocation, account/property selection or external API read is implemented.
- OAuth completion must be followed by a trusted lifecycle authorization result and provider health check before Discovery Planner may treat the integration as usable.
- Provider-specific OAuth scopes, issuer behaviour, token response semantics and official API access must be verified before an adapter is enabled.

## Security review checklist before first live provider

- Implement database-backed atomic single-use state consumption with expiry and tenant binding.
- Deploy `WebCryptoOAuthCrypto` only in a runtime with a secure Web Crypto implementation; retain runtime self-tests and secure deployment configuration.
- Implement encrypted vault storage, key rotation, temporary verifier expiry and tenant-scoped credential resolution.
- Bind callback to exact provider, client ID, issuer (where supported), redirect URI, owner-approved capability and scopes.
- Add rate limiting, callback abuse telemetry, safe audit events and cleanup for abandoned sessions.
- Verify provider's official OAuth documentation and API/partner authorization requirements.
- Run end-to-end tests for state replay, cross-tenant attempts, redirect substitution, client substitution, issuer substitution, scope escalation, expired codes, refresh, revocation and outage handling.
