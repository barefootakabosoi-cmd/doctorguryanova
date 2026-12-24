# Doctor site pilot — readiness and connection plan

This document defines the first live pilot boundary for doctorguryanova.ru. It does not authorize a connection, deployment, merge, spend, publication, or website mutation.

## Phase 0 — offline acceptance

Required before connection:
- Current branch CI green: PostgreSQL migrations/RLS, lint, tests, TypeScript and production build.
- Owner reviews the Draft PR and approves any merge separately.
- Production vault, trusted owner authentication, and integration callback infrastructure are reviewed before credentials are entered.
- A restore point and rollback plan are confirmed for the host application.

## Phase 1 — read-only baseline

Connect only the minimum required read scopes, one property at a time:
1. Search Console and/or Yandex Webmaster for search queries, impressions, clicks, CTR, position and indexing diagnostics.
2. Yandex Metrica for aggregated landing-page and conversion signals, without visitor-level sensitive data.
3. Public site inventory/crawl for URL, title, description, canonical, robots, status code and internal-link structure.
4. Advertising accounts only as read-only reporting, if the owner explicitly chooses to connect them.

Capture a baseline window (preferably 28 days, with a comparable prior period), data freshness, missing sources and known tracking limitations. Do not invent conversions or revenue when tracking is absent.

## Explicit exclusions

- No patient questionnaires, symptoms, consultation notes, contact details, payment details, authentication data or admin data enter the director's analytics store or model prompts.
- No medical content generation, rewriting or publication. Topic suggestions may be considered separately, but the doctor authors all medical text.
- No diagnosis, treatment, prescription, referral, booking or payment actions.
- No site code, metadata, canonical, redirects, robots, internal links or CMS changes in the first phase.
- No advertising spend, campaign edits, bid changes or budget changes.
- No automatic merge, deployment, preview rollout or production rollout.

## Phase 2 — owner-reviewed proposals

The director may prepare semantic clusters, query-to-URL maps, cannibalization hypotheses, metadata diffs and commercial opportunity proposals from observed evidence. Every item must include source, date range, confidence, assumptions, risks, affected URLs and a measurable success criterion. Medical-page changes require doctor review. Nothing is published or executed automatically.

## Phase 3 — narrow execution

Only after a separate written owner approval: enable one reversible non-medical capability at a time, with an explicit permission policy, resource scope, expiry, budget ceiling where relevant, approval gate, idempotency key, verification, audit trail and rollback. Keep the tenant execution kill switch available.

## Exit criteria

The pilot is considered useful only when the owner can see reliable source coverage, actionable evidence-backed opportunities, proposal history, measured outcomes and clear limitations. A ranking or revenue outcome is never guaranteed.
