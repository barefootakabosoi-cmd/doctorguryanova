# AI Business Director — Integration Hub

Status: portable foundation draft.

## Responsibilities

The Integration Hub resolves a provider adapter for one authenticated tenant and one concrete integration instance. It is the boundary between the portable core and provider-specific API clients.

- Provider factories are process-wide, immutable definitions.
- Credential-bearing adapter instances are created per tenant + integration invocation and are not globally cached.
- Connection metadata contains opaque credential references, never raw tokens or secrets.
- Credentials are resolved through a vault callback scoped to the trusted tenant and integration.
- Required OAuth/API scopes are checked against granted scopes before credentials are resolved.
- A connection must be in the connected state and explicitly grant the requested capability.
- The factory and the created adapter must both declare the requested capability.
- Credential lookup errors are converted to safe errors; provider secrets and raw vault errors are not returned to callers.

## Security boundary

The host application must authenticate the actor and construct TenantContext server-side. The connection repository and credential vault must enforce that the requested integration belongs to that tenant. A browser-supplied tenant ID, provider name, scope list, or credential reference is never authority.

The vault implementation must encrypt secrets at rest, support rotation/revocation, avoid logging values, and enforce tenant + integration binding on every lookup. Secret values are only exposed to the adapter factory callback in memory. The host should avoid retaining adapter instances beyond the operation that needs them.

The hub does not itself grant permission to execute business actions. The Permission Engine, owner approval checks, budget reservation, kill switch, and Action Dispatcher remain mandatory for mutations. Provider scopes are necessary but never sufficient authorization.

## Provider onboarding contract

Each provider implementation supplies a ProviderAdapterFactory with:
- stable provider identifier and implementation version;
- explicit capability allowlist;
- a factory that creates an adapter from a tenant-bound runtime context and ephemeral credentials.

A provider factory must not perform network calls during construction. Health checks, reads, mutations, and verification happen through the adapter methods. Mutating adapters must preserve the core requirements for idempotency and post-execution verification.

## Planned adapters

Initial contract tests use a demo ads provider only. Future adapters may include Yandex Direct, Yandex Metrica, Yandex Webmaster, Google Search Console, restaurant platforms, and event/ticketing providers such as Intickets, Yandex Afisha/Bilety, Radario, Timepad, and Ticketscloud. Each integration is conditional on documented official APIs or partner access, actual provider scopes, rate limits, and terms.

No live provider credentials or production integrations are added by this foundation change.
