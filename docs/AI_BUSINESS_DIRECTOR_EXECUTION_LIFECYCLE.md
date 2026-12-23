# AI Business Director — Action Execution Lifecycle

Status: foundation draft; infrastructure adapters are not yet implemented.

## Execution sequence

1. A trusted server-side caller loads the persisted action inside a tenant-scoped unit of work.
2. The dispatcher verifies that the action, integration, and capability belong to the same tenant.
3. The integration must be connected. The registered provider adapter must declare the capability.
4. The capability must explicitly support idempotency and post-execution verification. Unsupported providers fail closed.
5. The adapter health check must return `healthy`.
6. Inside a fresh tenant-scoped transaction, the dispatcher reloads the action and integration, checks that the immutable fingerprint has not changed, and rejects any prior execution record.
7. It reloads active permission policies and asks the trusted approval repository whether an owner approval exists for this exact action ID and fingerprint.
8. The deny-by-default permission evaluator checks the policy, resource, time window, hard per-action ceiling, currency, cost estimate, and approval threshold.
9. Provider capability metadata can impose an additional owner-approval requirement even when a policy would otherwise allow execution.
10. Financial capabilities require an estimated cost and a concrete tenant budget with a hard limit. The budget repository atomically reserves funds and appends the reservation ledger entry.
11. The action is moved to `running`, an execution record is persisted, and an audit event is appended in the same transaction.
12. Outside the database transaction, the provider adapter executes once using the persisted idempotency key.
13. The adapter verifies the provider result. The dispatcher records success only after verification.
14. If provider-confirmed actual cost is available, the reservation is settled. A confirmed zero-cost result releases it. If actual cost is not yet measurable, the reservation remains held for reconciliation.
15. Execution and audit records are updated/appended through a new tenant-scoped unit of work.

## Fail-closed and recovery rules

- No matching policy, tenant mismatch, disconnected integration, unsupported capability, unhealthy adapter, missing approval, or budget denial means no provider call.
- An existing execution record or an existing idempotent reservation blocks a second provider call. It must be reconciled before any retry.
- The dispatcher does not automatically retry provider calls.
- A typed adapter error may release a reservation only when the adapter explicitly guarantees that no remote side effect was applied.
- A timeout, generic exception, unverifiable result, or unknown provider outcome keeps the reservation held. The action requires reconciliation; it must not be blindly repeated.
- Provider-reported actual cost above the approved reservation is a verification failure and escalation condition.
- Audit summaries are bounded and apply basic credential-like value redaction. Adapters must still avoid returning sensitive content in summaries.
- Approval repositories must validate owner authority, tenant, exact action fingerprint, scope, decision, and expiry from trusted persisted records. A browser-supplied boolean is never an approval.

## Infrastructure contracts still required

- PostgreSQL implementations of tenant repositories and unit of work, including transaction-local RLS context.
- Atomic budget reserve/settle/release procedures with row locking, idempotency, ledger append, and aggregate updates.
- An approval repository that validates the approver's owner role and exact fingerprint.
- A credential vault and provider adapter registry with least-privilege scopes.
- Reconciliation tooling for held reservations and uncertain provider outcomes.
- Operational kill switch, owner-visible execution queue, alerts, and manual recovery workflow.
- Integration contract tests against provider sandboxes and tenant-isolation tests against a real PostgreSQL instance.

## Not enabled in this phase

No live ad account, payment provider, booking system, publishing platform, or restaurant/ticketing integration is connected by this foundation. No database migration has been applied to production. No spend, publication, deployment, or business operation is triggered by this documentation or by the dispatcher tests.
