# Portable Strategy Engine

The strategy engine is domain-agnostic. It ranks candidate initiatives against an
owner-defined objective, weights and hard constraints. Domain packs provide
candidates; the core does not invent business outcomes or provider capabilities.

## Inputs

Each candidate includes tenant identity, impact estimate, confidence, integer
minor-unit cost, currency, duration, effort/risk scores, required capabilities,
evidence, assumptions and risks. The objective supplies relative weights and
optional budget, currency, time-horizon, confidence and capability constraints.

## Decision model

Weighted scoring compares impact, speed, cost efficiency, confidence, risk and
effort. Hard constraints are evaluated separately: an option that exceeds an
owner limit is ineligible regardless of its score. Stable tie-breaking makes
results deterministic. Cross-tenant candidates, duplicate IDs and invalid
weights or values are rejected.

## Guardrails

- This is a decision-support ranking, not a financial or performance forecast.
- Candidate estimates and confidence are supplied by a domain pack or owner;
  the engine does not fabricate them.
- No budget is reserved and no action is executed.
- A recommendation does not imply approval. Execution must still pass the
  central permission engine, approval workflow, budget reservation, kill switch,
  idempotency, verification and audit.
- Evidence gaps and missing assumptions/risks are surfaced as limitations.

The engine can be reused by SEO, ads, restaurants, e-commerce, events/ticketing
and other domain packs without embedding those verticals in the core.
