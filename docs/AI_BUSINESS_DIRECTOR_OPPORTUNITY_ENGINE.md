# Business Opportunity Engine

This domain-neutral layer provides a common evidence-backed opportunity record and
deterministic triage before strategy generation. Domain packs and data connectors
discover opportunities; this package validates and prioritizes them.

Each opportunity includes tenant identity, category, detection/review dates,
status, impact/urgency/confidence/effort assessments, affected metrics, evidence,
assumptions, risks and a suggested next step. Assessment values are supplied by
a trusted domain analysis or owner; they are not probabilities or promises.

Priority weights are owner-configured and must sum to one. The engine returns a
transparent score breakdown and stable ordering. Missing evidence, assumptions
or risks block handoff into strategy. Dismissed, resolved and expired records
cannot be promoted as actionable discoveries.

The package does not create proposals, approve budgets or execute actions.
The next layer may convert an eligible opportunity into strategy candidates,
which still require the central permission and execution controls.
