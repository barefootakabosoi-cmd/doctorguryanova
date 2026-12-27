# AI Business Director — technical specification v1.1

Status: product and architecture specification. This document extends v1.0; it does not authorize Production changes, spending, publication, deployment, or autonomous execution.

## Product objective

AI Business Director is an owner-facing business intelligence and execution system. It proactively researches a business, discovers constraints and growth opportunities, develops economically grounded scenarios, asks the owner for missing information, and carries out only explicitly permitted work. It must not behave as a passive task list.

The product must be multi-tenant from the beginning: tenant-scoped business profiles, data, integrations, credentials, budgets, policies, actions, audit history, and learning. A shared core is extended through isolated Domain Packs.

## Core operating cycle

1. Observe the business using authorized sources.
2. Separate verified facts, estimates, assumptions, and unknowns.
3. Detect operational, commercial, marketing, product, and financial opportunities or risks.
4. Ask concise owner questions where information is missing.
5. Produce multiple scenarios (at minimum conservative, growth, and alternative) with assumptions, evidence, resource needs, timelines, expected outcomes, uncertainty, and risks.
6. Recommend a scenario with explicit reasoning.
7. Wait for owner approval wherever policy requires it.
8. Execute only approved and permitted actions.
9. Measure actual outcomes against forecast, record deviations, and update the next cycle.

## Autonomy modes

- Analyst: research, diagnose, and recommend; no execution.
- Director: develop strategy and plans; execution requires approval.
- Manager: may execute only within owner-defined standing permissions, resource caps, scopes, and budgets.

No mode can override hard prohibitions, tenant boundaries, or permission gates. No autonomous spend, ad launch/bid/budget change, external outreach, public publication, merge, deployment, or Production change without explicit authorization.

## Required core components

- Business Profile
- Business Analyst and Discovery
- Opportunity Detection
- Strategist and Strategy & Proposal Engine
- Scenario Planning
- Business Economics & Profitability Engine (mandatory; see below)
- Workflow Planner and Cycle Orchestrator
- Permission Engine and Execution Engine
- Controller and durable job lifecycle
- Integration Hub and Domain Packs
- Budget Engine and financial ledger
- Memory & Learning
- Owner Console and immutable audit/history

## Business Economics & Profitability Engine (mandatory)

Economic reasoning is a first-class decision layer, not an optional report. It must be used by Discovery, Opportunity Detection, Strategy/Scenario Planning, Budget Engine, and Owner Console.

### Required capabilities

1. Business economics: revenue, direct and indirect costs, fixed and variable costs, gross profit, contribution margin, operating profit, cash flow, working-capital needs, break-even point, and profitability by product/service/channel/customer segment where data supports it.
2. Unit economics: price, variable cost per unit, contribution per sale, fulfillment capacity/cost, refunds/cancellations where authorized, and marginal economics of incremental demand.
3. Acquisition economics: lead and customer acquisition cost (CPL/CAC), conversion at each funnel stage, LTV, LTV:CAC, payback period, and ROMI/marketing contribution. Definitions and attribution windows must be explicit and consistent.
4. Portfolio economics: compare offers and channels by contribution, capacity constraints, demand, acquisition difficulty, risk, and opportunity cost. Do not equate revenue with profit.
5. Scenario economics: estimate revenue, contribution, operating profit, cash requirements, payback, break-even, downside exposure, and sensitivity ranges for each scenario.
6. Budget control: compare proposed spend with available budget, approved policy caps, forecast incremental contribution, and worst-case exposure. Financial approval gates remain enforced by the Permission Engine.
7. Forecast vs actual: track forecast error, realized contribution, cost variance, and outcome confidence; use these to improve later estimates without silently changing owner-approved limits.

### Data integrity and uncertainty

- Never invent costs, revenue, margin, conversion, CAC, LTV, or profit.
- Every metric must carry period, currency, scope, source, timestamp, and calculation definition where applicable.
- Distinguish observed values from owner-entered values, estimates, and assumptions.
- If inputs are missing, ask the owner or return a clearly labeled range/sensitivity analysis; do not present false precision.
- Avoid double-counting costs and revenue. Document allocation rules for shared overhead.
- Use integer minor currency units for persisted monetary values; define FX source and timestamp when currency conversion is required.
- Do not infer patient-level or other restricted personal data to calculate economics. Use approved aggregate data only.
- Economic recommendations are decision support, not guarantees. Explain the evidence and uncertainty.

### Required outputs for every strategy/scenario

- expected revenue and contribution/profit (where calculable)
- gross/contribution/operating margin as appropriate
- required budget and non-financial resources
- break-even condition and expected payback period
- cash-flow/working-capital implications
- CAC/LTV/ROMI when applicable and supported
- downside case, key sensitivities, risks, confidence, and missing inputs
- measurable KPIs and forecast-vs-actual review date

If economics cannot yet be calculated, explicitly mark the scenario as economically unvalidated and list the minimum inputs required. Do not recommend scaling based only on traffic, impressions, leads, or top-line revenue.

## Owner Console

The owner interface must show: business snapshot; data/source coverage and freshness; opportunities; scenarios with economic comparisons; questions and missing inputs; approvals; integrations and health; budgets and permission policies; warnings; cycle history; audit log; forecast-vs-actual results.

## Tenant isolation and security

- All data access and writes are tenant-scoped and authorized server-side.
- Credentials are encrypted at rest and never exposed to browser clients, logs, model prompts, or owner-visible diagnostics.
- Model context is allowlisted and sanitized. Provider endpoints are server-controlled and host-allowlisted.
- Read-only integrations declare capabilities; discovery rejects write-capable sources and out-of-scope/personal data.
- Durable actions use idempotency, policy checks, budget reservation/settlement/release, and audit records.
- Missing credentials, policies, budgets, or tenant context fail closed.

## Initial pilot: doctorguryanova

- Use public website facts and approved aggregate Yandex Metrika data only.
- Do not ingest patient records, booking details, questionnaires, symptoms, clinical correspondence, or other patient data.
- Do not generate clinical advice or publish medical content. The doctor authors medical materials; AI may suggest non-clinical editorial topics only.
- Treat service pricing and business costs as owner-confirmed inputs; ask for missing expense, capacity, tax, payment, and acquisition data before claiming profitability.
- No autonomous ad spend, outreach, publication, booking changes, payment changes, or Production changes.

## Domain Packs and extensibility

The core remains industry-neutral. Domain Packs provide terminology, metrics, source adapters, workflows, and compliance constraints. Initial focus: Healthcare/Consultations (strict non-clinical business-only scope) and Events & Ticketing, with platform adapters only where documented API/partner access exists (for example Intickets, Yandex Afisha/Tickets, Radario, Timepad, Ticketscloud).

## Delivery and Production acceptance gates

1. Complete runtime wiring for tenant-bound credential vault and budget adapter.
2. Prove fail-closed behavior when writer credentials, tenant context, policy, or budget are absent.
3. Complete provider lifecycle tests: reservation, provider failure, actual usage settlement, unused reservation release, idempotent retry, and secret redaction.
4. Add and test safe read-only website and aggregate analytics sources.
5. Implement Owner Console integration health, consent, approval, economic inputs, and scenario comparison.
6. Run security review and complete CI on the exact PR head.
7. Conduct an owner-approved live acceptance test in a non-production-safe environment or isolated tenant context.
8. Prepare rollback and migration plan; obtain explicit owner approval before any Production migration, credential change, merge, or deployment.

Passing CI or merging a PR does not by itself authorize Production changes.
