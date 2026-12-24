# SEO Research and Opportunity Engine

## Scope

The package separates semantic analysis, tenant-scoped research ports and
owner-facing opportunity proposals.

## Opportunity types

- High impressions with low CTR: review title/description and intent fit; not
  proof of a snippet defect.
- Keyword gap: no page matched above the lexical threshold; verify SERP and URL
  inventory before proposing a new page.
- Possible cannibalization: several URLs have similar heuristic relevance;
  never merge or canonicalize automatically.

Priorities are deterministic triage scores, not revenue forecasts or ranking
probabilities. Confidence estimates evidence quality, not probability of
achieving a particular rank. The engine does not invent revenue, traffic lift,
budgets or business targets.

## Data-source contracts

Keyword research, search performance and site inventory are ports only. A
provider adapter must enforce tenant/integration binding, least-privilege
scopes, credential vault access, quotas, provider terms and source timestamps.
No live Yandex or Google connection is implemented by these contracts.

## Owner proposals

The proposal builder requires explicit success metrics and scenario
assumptions. It emits a draft proposal only. A proposal does not grant execution
permission.

## Execution boundary

SEO analysis is read-only. Metadata, internal links, page content, redirects,
canonical tags and sitemap changes must be separately represented as immutable
BusinessActions and pass the core Permission Engine, approval, kill switch,
verification and audit lifecycle. For the clinic pilot, medical claims and
educational copy require doctor approval; no medical text is auto-published.
