# AI Business Director — Integration Lifecycle

## Purpose

The lifecycle layer governs whether a tenant may begin, maintain, or revoke a provider connection. It is separate from the provider catalog and from the Integration Hub runtime. A catalog entry is not proof of an adapter, an account connection, an owner grant, or usable data.

## State model

- `catalog_only`: provider/capability is documented, but no real adapter is registered. No authorization flow may start.
- `awaiting_owner_approval`: a real adapter is registered and the requested capability/scope set is known; explicit owner approval is pending.
- `authorization_pending`: owner approved the exact least-privilege scope set; a separate trusted adapter/authorization callback may proceed.
- `connected`: provider authorization returned exactly the approved scopes.
- `degraded`: connection exists but a health check reported a provider/transport problem. Data-dependent decisions must be marked degraded or unavailable.
- `reauthorization_required`: credentials expired or provider authorization must be renewed.
- `disconnected`: owner revoked the local connection state; provider-side token revocation must be implemented by the provider adapter.
- `unsupported`: provider or capability is not in the vetted catalog.

## Safety rules

1. A provider must be present in the vetted catalog and marked `adapter_available`.
2. Every requested capability must have a registered adapter implementation.
3. The owner approves the exact declared scope set; extra, missing, or duplicate provider scopes are rejected.
4. Only owner actions may approve or disconnect. Only trusted system callbacks may record authorization and health results; an owner-facing route cannot forge provider outcomes.
5. Provider error details are stored only as short redacted codes. Raw provider messages, tokens, secrets, and credentials are not lifecycle metadata.
6. Credentials are not stored in this package. Credential vault access remains inside the Integration Hub callback boundary.
7. Every state transition and audit append must occur in one tenant-scoped database transaction.
8. PostgreSQL uses a transaction-scoped advisory lock to serialize first-time lifecycle creation, then row locking and version checks for updates.
9. RLS isolates every row by tenant. The lifecycle table intentionally does not FK to `integration_instances`, because an authorization request must exist before a connected integration instance exists.
10. No provider API call, OAuth redirect, credential acquisition, campaign mutation, payment, publication, or external side effect is implemented here.

## Runtime composition

Construct `PostgresIntegrationLifecycleStore` from the transaction-bound SQL connection exposed by `PostgresTenantRepositories.integrationLifecycle`. Invoke `IntegrationLifecycleManager` only inside the trusted `PostgresTenantUnitOfWork` callback so the active membership lock and transaction-local RLS context remain in force. A store constructed with an unscoped pool connection is unsupported.

## Current implementation boundary

All current provider catalog entries remain `catalog_only`. The tests use a deliberately synthetic catalog entry marked `adapter_available` to exercise the approval state machine; this does not enable any real provider. Provider-specific OAuth scopes and token revocation must be verified and implemented per official API/partner agreement before a catalog entry can become live.

## Follow-up work before a real connector

- Implement and test a provider-specific adapter against its official API.
- Verify exact OAuth scopes, tenant/account ownership, callback state binding, redirect URI and token refresh/revocation behaviour.
- Bind authorization callbacks to the initiating tenant, integration request, owner approval and correlation ID.
- Add encrypted credential-vault persistence and rotation; never put credential material in lifecycle rows or audit events.
- Run end-to-end authorization, expiry, revocation, provider outage, RLS and cross-tenant tests against disposable infrastructure.
