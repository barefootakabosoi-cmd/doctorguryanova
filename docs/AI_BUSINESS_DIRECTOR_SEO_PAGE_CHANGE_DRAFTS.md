# SEO Page Change Drafts

The SEO package can now create a validated, human-reviewable diff for page
Title and Description. It does not connect to a CMS and cannot publish.

## Guardrails

- Only the same safe relative URL may be targeted; external URLs and path
  changes are rejected.
- Only plain-text Title and Description are supported. Canonical, robots,
  redirects, schema markup, body copy and medical claims are out of scope.
- Title and description have conservative length bounds.
- Every draft needs rationale, timestamped evidence, measurable expected
  signals and documented risks.
- Drafts are explicitly `publishable: false`; they require owner approval.
- A domain pack can require an additional expert approval. The clinic pilot
  marks medical pages for doctor review.

## Future publishing adapter

A future CMS adapter must convert an approved draft into a canonical immutable
BusinessAction, re-read the current page immediately before mutation, reject
stale before-values, use provider idempotency, verify the persisted result and
append an audit event. It must not bypass the core dispatcher, tenant policy,
kill switch or approval checks.
