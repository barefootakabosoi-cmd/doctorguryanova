# AI Business Director — integration bundle

Status: implementation plan / security gate. This document does not mark any provider as connected.

## Scope

Implement one tenant-scoped Integration Hub bundle for:
- Yandex Metrika: read-only analytics (sessions, sources, landing pages, explicitly mapped goals).
- Upstash Redis: a dedicated AI-BD key namespace only; never expose the site's general Redis data.
- Telegram: owner notifications and approval links only; no patient-facing workflows and no symptom/diagnostic content.
- GitHub: repository metadata and read-only inspection, plus Draft PR creation after explicit owner approval; never merge, push to main, or deploy autonomously.

## Existing assets verified

- The app already has owner-authenticated, read-only provider health checks at `/api/admin/business-director/integrations/check`.
- Existing marketing code already reads Yandex Metrika data in `src/lib/marketing/metrika.ts`, using the site's environment configuration.
- The portable core defines `IntegrationAdapter`, `IntegrationAdapterRegistry`, tenant context, capability modes, and repositories.
- The integration lifecycle package and PostgreSQL lifecycle store already support tenant-scoped lifecycle state and redacted audit events.
- The current `integration_instances` registry is empty. Health checks are not equivalent to registered, usable adapters.

## Security gates — must pass before provider use

1. **Credential vault:** provider credentials must be encrypted at application level with an external key-encryption key (KEK) supplied through Vercel/KMS; ciphertext only in Postgres. Never store plaintext credentials in rows, logs, audit events, or browser payloads. Key rotation and credential versioning are required.
2. **Runtime roles:** do not broaden the existing read-only runtime DB role. Introduce a narrowly scoped server-side credential/lifecycle writer role or a dedicated security-definer boundary with strict tenant checks. Do not expose this capability to the browser.
3. **Tenant binding:** derive tenant identity only from the authenticated owner membership; never accept tenant_id from request JSON. Enforce RLS and tenant ownership on every read/write.
4. **Capabilities:** default to read-only. Telegram send and GitHub Draft PR are separately gated capabilities and require an owner-approved action. No autonomous spend, publication, merge, or deploy.
5. **Redis isolation:** use a dedicated namespace/prefix and separate credential with least privilege. Do not give the AI director the site's general Redis token or arbitrary key access.
6. **Audit:** record actor, tenant, provider, capability, decision, and redacted result. Never record tokens, headers, raw provider payloads, or patient data.
7. **No medical data:** this healthcare pilot must not read bookings, patient records, questionnaires, or medical communications.

## Adapter contracts

Each provider adapter must:
- implement the portable `IntegrationAdapter` contract;
- declare exact capabilities and modes;
- validate tenant-bound integration identity server-side;
- enforce request timeout, bounded response size, pagination limits, and safe error mapping;
- return normalized aggregate data with source timestamp and freshness;
- have unit tests with mocked provider responses and negative cross-tenant tests.

## Provider acceptance tests

### Yandex Metrika
- Verify counter ownership against the tenant's configured counter mapping.
- Fetch aggregate visits, traffic sources, top landing pages, and explicitly mapped goals.
- No user-level or personal data; no writes to the counter.
- Confirm that missing/unmapped goals are reported as unavailable, not inferred.

### Upstash Redis
- Provision a separate AI-BD namespace/credential before enabling the adapter.
- Verify only prefixed keys are visible and operations are limited to the required AI-BD cache/data contract.
- Prove cross-tenant key access is denied.

### Telegram
- Verify bot identity with getMe.
- Bind notifications to the verified owner chat only.
- Send only after owner-approved notification action; no broadcast or patient chat handling.
- Verify idempotency and redacted audit records.

### GitHub
- Verify repository allowlist and minimum token scopes.
- Read repository metadata and selected files.
- Create Draft PR only from an isolated feature branch after owner approval.
- Test that merge, main-branch push, and deployment operations are unavailable.

## Rollout

1. Add credential vault and narrowly scoped server-side persistence boundary.
2. Add tenant-scoped provider registry and lifecycle wiring.
3. Implement and test all four adapters.
4. Add Owner Console connect/verify controls and explicit capability grants.
5. Run isolated integration tests with mocked providers, then owner-approved live read-only checks.
6. Only after review and explicit release approval, deploy to Production.

## Current limitations

The current green health-check statuses prove only that the existing environment credentials can reach the provider health endpoints. They do not prove that the Integration Hub can use these providers. No provider is to be marked `connected` until the acceptance tests above pass.
