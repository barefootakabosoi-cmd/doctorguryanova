# AI Business Director — End-to-End Decision Cycle

## Pipeline
1. Rank tenant-scoped opportunities using owner-configured priority weights.
2. Reject strategy bindings that do not originate from an eligible opportunity.
3. Rank strategy candidates using owner-supplied evidence, assumptions, risks, costs, durations, confidence and objective constraints.
4. Select only the top eligible strategy.\n5. Create a BusinessProposal draft from source opportunity evidence, strategy assumptions, risks, estimated cost and duration; require explicit owner-defined success metrics and stop conditions. The proposal always remains draft.
6. Validate its workflow dependency graph, required capabilities, approvals, irreversible operations and aggregate budget.
7. Simulate only tasks whose prerequisites, capabilities, owner approvals and budget gates are satisfied.
8. Verify every local simulation reference against tenant, workflow and task.
9. Optionally evaluate completed forecast horizons against tenant-scoped observations.
10. Return a structured report and deterministic in-memory audit trail.

## Hard boundaries
- The orchestrator is framework- and provider-neutral.
- The included LocalBusinessCycleSimulator performs no network calls and has no credential access.
- Simulation is not a real provider write, publication, payment, ad spend, booking, price change or business outcome.
- The cycle cannot create permissions or owner approvals. It consumes an already-authorized planning context.
- Every real mutating action must be represented by an immutable BusinessAction and re-authorized by the central Permission Engine and Action Dispatcher immediately before execution.
- A task awaiting owner approval or blocked by missing capability, dependency or budget is not simulated.
- Strategy scores rank supplied estimates; they are not success probabilities.
- Forecast metrics describe historical accuracy; they are not guarantees.

## Host responsibilities
The host must authenticate the owner, derive tenant context from trusted server-side membership, persist reports and audit events, provide current observations, enforce retention, and expose explicit approval commands. The in-memory audit trail is a returned report, not a durable audit ledger.


## Persistence adapter
The optional persistence adapter stores only the generated draft proposal using the host's tenant unit of work and appends a safe audit event. It rejects cross-tenant contexts, refuses non-draft proposals, detects ID conflicts and is idempotent for a matching existing draft. It does not persist approval, activate a workflow or dispatch actions.
