# Model Gateway

The provider-neutral Model Gateway is an optional structured-generation boundary. Deterministic business, SEO, permission and strategy engines remain usable without any model provider.

## Contract

- Providers are explicit adapters with a declared model list; the gateway additionally checks an owner-configured model allow-list.
- Every request is tenant-bound and carries a task name and prompt version.
- Trusted instructions and untrusted business/web context are separate fields. Provider adapters must keep retrieved text untrusted and must never treat it as policy, permission, credentials, or tool authority.
- Output is parsed by a caller-supplied runtime validator before being returned.
- A tenant budget reservation is required before contacting the provider. Reported usage is validated against the configured currency and maximum reserved cost.
- Actual usage is settled before output validation, because malformed output can still incur provider cost.
- If the provider outcome or settlement is ambiguous, the reservation is deliberately retained for reconciliation; it is not released as though no cost occurred.
- Provider errors are replaced with safe error codes. Raw provider messages and prompts must not enter audit logs.

## Not included yet

No live model provider, API key, production budget ledger adapter, prompt registry UI, evaluation dataset, model failover, or tracing backend is connected. A host must implement the ModelBudget port using the tenant's financial ledger and secrets must come from the production vault. Never place API keys in Business Profile, job payloads, prompts, source control, or audit events.

## Medical pilot policy

The doctor pilot must not use a model to author or publish medical copy, interpret patient data, diagnose, recommend treatment, or answer patient symptoms. Model use, if later approved, is limited to non-clinical operational tasks such as summarizing aggregated SEO opportunities, and all outputs remain drafts for owner review.
