# AI Business Director — integration bundle

Status: implementation plan / security gate. This document does not mark any provider as connected.

## Scope

Implement one tenant-scoped Integration Hub bundle for:
- Yandex Metrika: read-only analytics (sessions, sources, landing pages, explicitly mapped goals).
- Upstash Redis: a dedicated AI-BD key namespace only; never expose the site's general Redis data.
- Telegram: owner notifications and approval links only; no patient-facing workflows and no symptom/diagnostic content.
- GitHub: repository metadata and read-only inspection, plus Draft PR creation after explicit owner approval; never merge, push to main, or deploy autonomously.
- AI/model providers: a provider catalog and tenant-scoped model connections managed from the same Owner Console Integration Hub. Initial candidates include GigaChat, OpenAI, Anthropic Claude, Google Gemini, DeepSeek, and compatible OpenAI-style APIs. Availability depends on provider account, API access, region, and credentials; listing a provider does not imply it is configured or available.

## AI provider management

AI providers belong in the same Integration Hub, under a distinct **AI & language models** category. They use the shared connection lifecycle and encrypted credential vault, but expose model-specific configuration and controls:
- Connect/disconnect a provider and verify credentials with a safe, non-content health check.
- Discover available models from the provider where supported; otherwise require an explicitly configured model identifier.
- Select a default model and optional task-specific routing (for example: strategy/research, analytics summaries, code assistance, classification, and embeddings).
- Configure explicit fallback order; fallback must not silently change a task's data-access permissions or capability level.
- Set per-tenant usage limits and budget alerts where provider APIs expose reliable usage/billing controls. The system must fail closed when a hard limit cannot be enforced; it must not claim a provider-side spending cap exists when it does not.
- Show provider/model status, last verification, latency, and safe error category without exposing credentials, prompts, raw provider responses, or sensitive business data.
- Keep provider credentials and model choices isolated by tenant. Never reuse one tenant's API key for another tenant.

Model access is not blanket permission to execute business actions. The AI Core may propose or perform only operations separately allowed by the Permission Engine and approved by the owner. Connecting a model does not authorize autonomous spending, advertising changes, publication, database writes, patient-data access, GitHub merges, or deployment. The healthcare pilot must not send patient records, booking details, questionnaires, or medical communications to any model provider. Medical articles and patient-specific advice remain outside the AI director's generation scope.

## Same-cabinet provider catalog

The Owner Console should present a provider catalog, not a hardcoded list of four integrations. Each catalog entry has:
- category, provider name, description, and availability state (available, experimental, planned, unavailable);
- supported auth method and required scopes;
- declared capabilities and read/write mode;
- setup/verification flow and required configuration fields;
- tenant-specific connection status and last verification;
- disconnect/revoke path and audit history.

The catalog and adapter registry must be extensible: adding a provider should normally mean adding a provider manifest and adapter, not changing shared UI or core permission logic. Do not display a provider as connectable until its adapter, auth flow, credential handling, and tests are implemented. Keep planned providers visibly distinct from ready providers.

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
7. **No medical data:** this healthcare pilot must not read bookings, patient records, questionnaires, or medical communications, and must not send such data to any AI provider.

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

### AI/model providers
- Verify credentials using provider-supported non-content endpoints where possible; never send user or patient content as a connectivity probe.
- Enforce model allowlists and tenant-specific routing configuration.
- Test timeouts, rate limits, provider outages, malformed responses, and safe fallback behavior.
- Verify usage accounting and budget enforcement; where hard provider-side caps are unavailable, clearly disclose that limitation and block usage if the configured local control cannot reliably enforce the owner's limit.
- Test that model invocation alone cannot bypass the Permission Engine or invoke unapproved execution tools.
- Test that no healthcare patient data enters prompts, logs, traces, or provider requests.

## Rollout

1. Add credential vault and narrowly scoped server-side persistence boundary.
2. Add tenant-scoped provider registry and lifecycle wiring.
3. Implement and test the four initial non-AI adapters and the AI provider catalog/adapter contract.
4. Add Owner Console connect/verify controls, model selection/routing, and explicit capability grants.
5. Run isolated integration tests with mocked providers, then owner-approved live read-only checks.
6. Only after review and explicit release approval, deploy to Production.

## Current limitations

The current green health-check statuses prove only that the existing environment credentials can reach the provider health endpoints. They do not prove that the Integration Hub can use these providers. No provider is to be marked `connected` until the acceptance tests above pass. The AI provider names above are catalog candidates, not implemented or connected integrations.
