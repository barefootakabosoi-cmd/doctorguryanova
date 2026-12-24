# SEO Research Orchestrator

`collectSeoResearchSnapshot` collects keyword, search-performance and site
inventory data independently for one tenant and property.

## Behavior

- Validates tenant/property and an ascending ISO date range before source calls.
- Runs provider requests independently; one failed provider does not discard
  successful data from other providers.
- Validates record shape and basic numeric/date bounds, excluding invalid rows.
- Reports each provider as `success`, `partial` or `unavailable` with record
  counts and safe diagnostics.
- Arbitrary provider exception text is withheld to prevent credential or
  account-data leakage.
- Missing integrations are reported as unavailable, never as a successful
  empty dataset.

## Trust boundary

The registry and adapters must enforce tenant-to-integration binding,
least-privilege scopes, quotas and vault-backed credential access. The
orchestrator passes only the tenant-scoped request and never accepts credentials.
It does not itself authorize mutations or publish content.

The next layer may run semantic analysis only over the returned snapshot and
must preserve its source-status metadata so proposals disclose missing data.
