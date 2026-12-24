# Durable jobs and scheduling

The jobs package adds a tenant-scoped PostgreSQL queue and a one-job worker invocation. It is an execution primitive, not a deployed scheduler service.

## Queue guarantees

- Every operation is performed using a SQL connection already bound by `PostgresTenantUnitOfWork`; the queue constructor validates and pins one tenant ID.
- RLS is enabled and forced on `ai_business_director_jobs`. The table has a tenant/dedupe unique key and bounded JSON payloads.
- Claim uses `FOR UPDATE SKIP LOCKED`, a bounded lease, periodic lease renewal, and a compare-by-lease-owner completion/failure update.
- Expired leases are recovered; exhausted attempts become dead-letter records. Retry delay uses bounded exponential backoff.
- Error storage accepts only short safe codes. Provider exception text and payloads are not persisted by the worker.
- A dedupe key is stable across retries and scheduled invocations. Handlers must still be idempotent because a worker can lose its lease after an external side effect.
- A worker handles one job per invocation and accepts an abort signal. Production handlers must honor cancellation and use the central Action Dispatcher for every external mutation.

## Scheduling contract

A host scheduler (for example, a protected Vercel Cron endpoint or a dedicated worker service) should authenticate the invocation, establish a trusted tenant context, enqueue due work with a deterministic tenant + schedule + time-bucket dedupe key, then invoke a bounded worker batch. The repository does not yet include a deployed cron route, global cross-tenant scheduler, job dashboard, or worker deployment configuration.

Do not query across tenants using a browser-supplied tenant ID. A global scheduler requires a separate privileged service design and security review; this tenant-scoped queue intentionally does not implement a cross-tenant bypass.

## Pilot defaults

- Begin with read-only SEO/analytics collection jobs only.
- Per-tenant concurrency: 1 until measured.
- Short leases with renewal for long-running work; handlers must observe abort.
- Maximum attempts: 5; dead-letter review is owner-visible operational work.
- No job may directly publish content, spend ad budget, edit prices, change bookings, or mutate patient data.
- The tenant execution kill switch and Action Dispatcher remain mandatory for all mutating work.
