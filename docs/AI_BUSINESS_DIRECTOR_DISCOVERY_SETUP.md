# Business Discovery runtime setup

The owner-only Discovery endpoint is implemented in the Draft PR. It is intentionally unavailable until the following isolated credentials and owner-approved budget policy are configured. Do not copy secrets into Git, PR text, logs, or ChatGPT.

## Database roles

Run the existing SQL scripts as the Neon database administrator only after reviewing them:

- `scripts/provision-ai-business-director-readonly-role.sql`
- `scripts/provision-ai-business-director-credential-writer-role.sql`
- `scripts/provision-ai-business-director-profile-writer-role.sql`

Use separate credentials for each role. Configure these server-only Vercel variables:

- `AI_BD_RUNTIME_DATABASE_URL` — read-only runtime role.
- `AI_BD_CREDENTIAL_WRITER_DATABASE_URL` — credential-envelope writer role.
- `AI_BD_PROFILE_WRITER_DATABASE_URL` — aggregate Business Profile writer role.

No role provisioning or Vercel environment changes are performed by this PR.

## Credential encryption

Generate a cryptographically random 32-byte key and base64-encode it using a trusted secret manager or local secure process. Configure:

- `AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID`
- `AI_BD_CREDENTIAL_ENCRYPTION_KEY`

Never use a weak, reused, committed, or browser-visible key. Rotation requires a planned envelope re-encryption procedure.

The Owner Console's API-key field sends the key to an owner-only same-origin endpoint. The server encrypts it with AES-256-GCM and stores only the tenant-bound envelope. The plaintext is not returned or logged.

## Model provider and cost ceiling

Configure server-only values:

- `AI_BD_DISCOVERY_PROVIDER` — stable provider identifier, for example `openai-compatible`.
- `AI_BD_DISCOVERY_ENDPOINT` — HTTPS endpoint only.
- `AI_BD_DISCOVERY_PROVIDER_HOSTS` — comma-separated exact host allowlist for the provider endpoint.
- `AI_BD_DISCOVERY_MODEL` — one model ID.
- `AI_BD_DISCOVERY_PROVIDER` — provider identifier used to find the connected tenant integration.
- `AI_BD_DISCOVERY_INPUT_COST_PER_1K_MINOR` and `AI_BD_DISCOVERY_OUTPUT_COST_PER_1K_MINOR` — verified provider rates in minor currency units per 1,000 tokens.
- `AI_BD_DISCOVERY_MAX_COST_MINOR` — maximum reservation per run.
- `AI_BD_DISCOVERY_MAX_INPUT_CHARS` — hard input cap (maximum 50,000).
- `AI_BD_DISCOVERY_MAX_OUTPUT_TOKENS` — hard output cap (maximum 4,000).

The rates and model endpoint must be verified against the provider's current tariff before enabling calls. Incorrect rates can understate actual costs; keep the per-run maximum conservative.

## Public website source

- `AI_BD_DISCOVERY_WEBSITE_HOSTS` — comma-separated exact HTTPS host allowlist. For the pilot this should contain only the business's verified public website hostname(s).

Only Business Profile website URLs on these hosts are considered. Redirects, cookies, query strings, admin/API, booking, payment, patient, account, profile and blog/article paths are excluded. Pages are size- and time-limited.

## Owner-approved budget policy

Before any model call, create/verify the provider integration, budget and active permission policy in the Director's own database. The runtime resolves the integration, budget and policy from the authenticated tenant's own records; it does not accept their IDs from the browser or a shared environment variable. The policy must exactly match:

- provider: `AI_BD_DISCOVERY_PROVIDER` (one connected integration per tenant)
- capability: `model.generate`
- resource pattern matching `model-gateway`
- approval mode: `never` only after the owner explicitly approves a standing per-run authorization
- currency: `AI_BD_DISCOVERY_CURRENCY`
- per-action max amount at least `AI_BD_DISCOVERY_MAX_COST_MINOR`
- cumulative budget limit within the owner's separately approved budget.

The currency is taken from the tenant Business Profile. The runtime requires exactly one matching connected provider integration and exactly one active standing policy. If the policy, reservation, currency or budget check fails, the model call is denied. A failed or ambiguous provider call keeps its reservation for reconciliation.

## Scope and rollout

The first runtime source is the public website only. It does not read patient, booking, payment, Telegram, or advertising data and cannot publish, contact prospects, change campaigns, or deploy code. Discovery returns a report to the owner console; it does not automatically execute recommendations.

Run this first in a non-production environment. Production credentials, role provisioning, standing budget approval, merge and deployment require separate explicit owner authorization.
