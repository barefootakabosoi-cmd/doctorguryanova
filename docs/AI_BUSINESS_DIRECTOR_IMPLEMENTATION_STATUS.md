# AI Business Director — implementation status

Updated: 2026-12-24  
Working branch: `feat/ai-business-director-foundation-2026-12-23`  
Pull request: Draft PR #2. No merge or production deployment is authorized by this document.

## Implemented in the repository

### Portable business and strategy domain
- Tenant-aware core contracts and hexagonal ports.
- Business Profile with versioned profile facts, goals, constraints, prices, metrics and explicit unknowns.
- Universal opportunity records, evidence gates and owner-configured priority weights.
- Strategy ranking with owner-defined weights, budget/time/capability constraints, evidence, assumptions, risks and explicit limitations.
- Domain Pack SDK and initial Restaurant + Events & Ticketing packs.
- Provider catalog for Yandex/Google search, analytics, ads, restaurant systems and ticketing platforms. Catalog-only means not connected and not production-ready.
- Discovery Planner maps required business inputs to potential providers, checks freshness and permissions, and reports missing/blocked/stale inputs.

### Execution and safety
- Permission Engine with tenant/resource/capability/time/amount constraints.
- Owner approval bound to an immutable action fingerprint.
- Action Dispatcher with fresh policy checks, tenant execution kill switch, idempotency, verification, budget reservation and reconciliation-safe handling of uncertain provider outcomes.
- PostgreSQL tenant repositories, transaction-bound tenant context, RLS migrations and budget ledger.
- Integration lifecycle state machine and PostgreSQL persistence.
- OAuth 2.0 Authorization Code + PKCE protocol contract with state binding, single-use callback session semantics, issuer/client/redirect checks, exact scopes and vault callbacks.
- Deterministic local Demo Ads Adapter. It makes no network calls and changes no real ad account.

### SEO and commercial intelligence
- Semantic query normalization, clustering and query-to-URL matching.
- SEO opportunity analysis and evidence-backed proposal drafts.
- Resilient source orchestration with partial/unavailable states and safe error reporting.
- SEO research-cycle composition and page metadata drafts with human/doctor review gates.
- Business Economics Engine with explicit missing-data handling and integer money arithmetic.
- Forecast Learning primitives for forecast-versus-actual evaluation.
- Multi-step Workflow Planner with dependency graph validation, approval/capability gates, irreversible-action warnings and budget estimation.
- Owner Console read model for operational status, pending approvals, opportunities, executions, integrations, budgets and alerts.

### Quality assurance
- Unit and integration-style tests for domain packages, dispatcher, OAuth protocol, lifecycle, PostgreSQL adapters, RLS and financial constraints.
- CI workflow validates PostgreSQL migrations, lint, test suite, TypeScript and production build.
- CI must be checked against the current HEAD; a prior successful run does not validate later commits.

## Explicitly not complete (requires external infrastructure or owner decisions)

1. **Production credential vault**: encrypted secret storage with KMS/envelope encryption, key rotation, deletion, tenant/provider binding and operational key management.
2. **Durable OAuth callback runtime**: PostgreSQL-backed atomic authorization session store, HTTPS callback route, trusted authenticated owner session, rate limits and provider-specific token exchange/refresh/revoke.
3. **Live provider adapters**: Yandex Webmaster, Search Console, Metrica, Direct, restaurant POS/reservations, ticketing providers. Every adapter needs official API documentation, scopes, account/property binding, pagination, rate limits and integration tests.
4. **Owner-facing application**: actual mobile-first screens, server routes, authentication/RBAC, approval commands, policy/budget management and audit browsing. The Owner Console currently supplies read-model contracts, not a deployed UI.
5. **Deployed scheduler/worker operations**: the tenant-scoped durable PostgreSQL queue, leases, bounded retries, dead-letter state, expired-lease recovery and one-job worker invocation now exist. A protected cron endpoint/worker deployment, lease heartbeat in the host, dead-letter UI, global scheduling service and production runbooks remain host infrastructure work.
6. **Live model operations**: the provider-neutral Model Gateway contract, owner model allow-list, structured output validation, tenant budget reservation/settlement and ambiguous-outcome reservation handling now exist. No live model adapter, production budget ledger adapter, prompt registry UI, evaluation dataset, model failover or provider credentials are connected.
7. **Autonomous learning remains disabled**: tenant-scoped memory persistence, provenance, expiry and bounded retention are now implemented. Forecast calibration remains descriptive; no model training, autonomous preference inference or policy mutation is enabled.
8. **Operational deployment and observability**: monitoring, alerting, tracing, backup/restore drills, incident procedures and production security review.
9. **Multi-tenant validation**: independent pilot tenants with separate data, credentials, permissions, budgets and histories, including negative isolation tests across all future adapters.

## What “ready without connecting” means

The portable domain foundation and local testable planning/simulation layers can be developed without live accounts. Real data collection, external writes, real OAuth token lifecycle, autonomous operation and a complete owner product cannot honestly be declared ready until the dependencies above are implemented and tested.

## Non-negotiable release boundaries

- Keep PR #2 Draft until the owner explicitly requests otherwise.
- Do not merge to `main`, deploy Production, or enable Preview rollouts without explicit approval.
- Never store credentials in source code, examples, prompts or audit logs.
- Do not claim a provider is connected merely because it exists in the catalog.
- Never make external spend, publication, price, quota, refund, booking or other mutating actions without current owner-approved permissions and budget.
- Medical content remains doctor-authored and requires doctor review; no autonomous medical writing or publication.


## Latest addition: end-to-end simulation cycle
- Added a complete deterministic pipeline from opportunity triage through strategy selection, workflow planning, local simulation, verification and optional forecast evaluation.
- Added tenant-binding checks between opportunities, strategy candidates, workflows and forecast observations.
- Added explicit simulation results and cycle audit events; approval-blocked tasks remain unexecuted.
- The orchestrator is local-only and cannot call external providers or use credentials.
- This is not a production worker, durable scheduler, real provider execution or persistent audit trail.

- **Proposal generation**: the end-to-end cycle now creates a BusinessProposal draft from the selected opportunity and strategy, requiring owner-defined success metrics and stop conditions. It remains draft and is never auto-approved.

- **Cycle proposal persistence adapter**: stores the cycle's draft proposal through the host's tenant-scoped PostgreSQL unit-of-work port, appends a safe audit event, rejects cross-tenant contexts and conflicting IDs, and is idempotent for a canonical matching draft. It does not approve or execute the proposal.

## Owner Console PostgreSQL read adapter
- Added a read-only PostgreSQL projection for persisted proposals, execution history, integration health, active budget limits, committed reservations and settled spend.
- The adapter requires a transaction-bound connection from the tenant unit of work and applies explicit tenant predicates alongside database RLS.
- Integration and failed-execution conditions become owner-visible alerts; a tenant-scoped recent audit timeline is included with summary redaction. Sensitive provider payloads and credentials are not queried.
- The initial reader did not include opportunities; this was superseded by the durable opportunity repository and Owner Console projection documented below.
- Scenario cost is shown only when a proposal has exactly one scenario. Multi-scenario proposals do not get a misleading single-number estimate.
- This is a data adapter, not an owner-facing UI or an authorization/approval endpoint. Authentication, role enforcement and tenant context creation remain responsibilities of the host application.


## Durable opportunities and forecast learning persistence
- Added migration 008 for tenant-scoped `business_opportunities`, lifecycle status, versioning, evidence, assumptions, risks, and review dates; PostgreSQL RLS is enabled and forced.
- Added the core `OpportunityRepository` port and PostgreSQL implementation. Opportunity creation validates tenant ownership and evidence, requires UUID identifiers, lists are tenant-filtered, and lifecycle changes use compare-and-set with an explicit transition graph. Terminal states cannot be reopened through this adapter.
- Wired opportunity persistence into `TenantRepositories`, so it is available only within the trusted tenant unit of work.
- Owner Console now reads persisted open opportunities. It displays the impact assessment separately from priority: no ranked priority is claimed until owner-configured priority weights are supplied.
- Extended forecasts with explicit issue time, horizon end, and evidence references. Legacy forecasts are backfilled to a 30-day horizon and retain their existing evidence/assumption gaps rather than being silently treated as validated.
- Added a tenant-scoped PostgreSQL forecast repository. It persists forecasts with explicit evidence and assumptions, accepts an actual result only after the forecast horizon and only once, and loads completed forecast/actual pairs for evaluation. Legacy records without evidence or assumptions are counted as excluded.
- Added tests for tenant boundaries, legal opportunity transitions, forecast evidence, post-horizon observations, duplicate actual prevention, and Owner Console opportunity projection. PostgreSQL CI now applies migration 008 and exercises opportunity RLS with two tenants.
- No live data providers are connected. Forecast evaluation is descriptive; it does not train a model, guarantee future performance, or trigger business actions.


## Owner Console forecast calibration summary
- The PostgreSQL Owner Console reader now evaluates completed tenant forecasts against persisted actual observations inside the same transaction-bound tenant context.
- The read model exposes evaluated sample count, MAE, MAPE, prediction-interval coverage, excluded legacy forecast count and explicit limitations; individual forecast observations are not exposed in the dashboard summary.
- Empty samples remain null/unknown rather than being presented as zero error or 100% accuracy. Missing legacy evidence and zero-valued actuals are disclosed by the evaluation service.
- Forecast metrics are descriptive only. Small samples are not a reliability guarantee, no model is trained, and no business action is triggered.
- The read adapter performs tenant-scoped forecast and actual-result queries; the framework-neutral Owner Console validates tenant ownership and metric ranges.


## Durable business cycle history
- Migration 009 adds tenant-isolated `business_cycle_runs` snapshots and append-only ordered `business_cycle_run_events`, both protected by forced PostgreSQL RLS.
- The portable core exposes a `BusinessCycleRunRepository` port; the PostgreSQL adapter supports tenant-scoped create/get/list and append/list timeline events.
- Cycle history persistence records the complete decision report, selected candidate, optional draft proposal link, and ordered safe audit timeline. The original separate persistence helpers remain available; the new `persistBusinessCycleResult` path writes a new draft proposal, its audit event, the cycle snapshot and its event timeline in one tenant transaction, avoiding a proposal-without-history partial commit.
- Snapshot sanitization is recursive across nested objects and arrays, including credential-like values outside the event summaries; the Owner Console detail reader applies a second redaction pass before returning report data. Generic `token=...` values are redacted alongside bearer credentials and named secret fields.
- Cycle snapshots are immutable at the adapter contract level (create-only; no update/delete methods), report payloads are capped at 1 MiB, event summaries are sanitized and capped, and event ordering is explicit.
- The history distinguishes recommendations and local simulations from real provider execution. It does not record simulations as actual business outcomes and cannot dispatch actions.
- The Owner Console PostgreSQL read adapter now returns the 20 most recent cycle summaries with state, timestamps, proposal/candidate references and event counts, and can load a tenant-scoped detail snapshot with its ordered timeline.
- Cycle history list/detail reads apply explicit tenant predicates alongside forced RLS; cross-tenant IDs return no detail. The framework-neutral overview sorts recent runs and validates timestamps/event counts.
- PostgreSQL CI seeds a cycle and timeline event and checks tenant RLS isolation. Real approval/execution/result linkage remains a later integration stage behind the central dispatcher and owner approval controls.


## Durable jobs and model gateway foundation (24 December 2026)
- Migration 010 adds a tenant-isolated durable job queue with bounded JSON payloads, unique tenant/dedupe keys, lease fields, attempt ceilings, retry/dead-letter states and forced RLS.
- `PostgresTenantJobQueue` requires a connection already inside the trusted tenant unit of work. It uses row-lock-safe `SKIP LOCKED` claiming, lease-owner compare-and-set completion/failure, expired-lease recovery and bounded exponential retry.
- Worker runtime handles one job per invocation, accepts cancellation, sanitizes failure codes and never stores raw provider exceptions. Handlers must be idempotent and all external writes still pass through the central Action Dispatcher.
- PostgreSQL CI applies migration 010 and seeds two tenants' jobs to verify tenant RLS isolation.
- Model Gateway defines provider/model allow-lists, tenant-bound task and prompt versions, separation of trusted instructions from untrusted context, runtime output validation, pre-call cost reservation and post-response settlement.
- Actual provider cost is settled before output validation. Ambiguous provider or settlement outcomes retain the reservation for reconciliation rather than incorrectly releasing it.
- Tests cover model allow-list, budget gates, malformed output, cost ceilings and ambiguous outcomes; queue tests cover tenant binding, lease bounds and SQL row-lock claiming.

## Remaining hard boundary before a live pilot
- The queue is a persistence/runtime primitive, not a deployed cron or worker service. No global cross-tenant queue bypass is provided.
- No production secrets vault/KMS, OAuth callback route/session store, token refresh/revocation service, live data provider adapters, live model provider or production model-budget ledger adapter exists yet.
- No actual Owner Console web UI, authentication/approval screens, job dashboard or operational monitoring/alerting deployment exists yet.
- Therefore the repository is ready for an offline acceptance and staged integration review, but it is not yet a turnkey production SaaS or a connected doctor-site pilot. The next step is a deliberately read-only host integration after owner review, not enabling automatic execution.
- Doctor pilot boundaries and phased connection plan: `docs/AI_BUSINESS_DIRECTOR_DOCTOR_PILOT_READINESS.md`.


## Tenant-scoped Business Memory (24 December 2026)
- Added a PostgreSQL-backed memory store using the existing tenant-isolated `memory_records` table. It must be constructed with a transaction-bound connection and trusted tenant ID.
- Supports business, decision, execution, forecast, strategy and owner-preference records with source reference, confidence, observed time and optional expiry.
- Validates tenant binding, UUID identity, retention windows, confidence, source length, object payload shape, payload byte size and rejects common credential/clinical-data key names and bearer tokens.
- Recall excludes expired records; pruning uses bounded tenant-scoped batches and `SKIP LOCKED`.
- Migration 011 adds database constraints for JSON object shape, maximum payload size, source-reference size and valid retention windows. CI now applies migrations 001–011 and verifies memory RLS isolation across two tenants.
- This is a persistence primitive, not an autonomous learner. Host-side allow-listed schemas and data minimization remain mandatory; it is not a general PII detector.
- Medical pilot excludes patient identities, questionnaires, symptoms, consultation notes, diagnoses, images, payment data and other clinical records. Only aggregated business/SEO decisions and outcomes may be considered.
