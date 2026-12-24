# Tenant-scoped Business Memory

The memory package adds a PostgreSQL-backed operational memory store using the existing tenant-scoped `memory_records` table.

## Rules

- Store is constructed with a transaction-bound connection and one trusted tenant ID; cross-tenant writes are rejected before SQL.
- Supported memory types: business, decision, execution, forecast, strategy and owner preference.
- Records retain source reference, confidence, observation time and optional expiry.
- Content is bounded and rejects credential-like fields, bearer tokens and keys that indicate patient/clinical records.
- Expired records are excluded from recall and can be pruned in bounded, tenant-scoped batches.
- Migration 011 adds database-enforced object shape, payload-size, source-reference and retention-window constraints; the table already has forced RLS.
- Memory is an evidence cache, not an authority source. Current permissions, budgets, owner approvals and execution kill switch must always be re-read; memory can never grant capabilities.

## Medical pilot exclusion

Do not store patient identities, contact details, questionnaires, symptoms, consultation notes, diagnoses, images, payment data or other clinical records. The package rejects common sensitive key names, but it is not a general-purpose PII detector; host-side data minimization and allow-listed operational schemas remain mandatory. The doctor pilot may store aggregate SEO decisions, owner preferences and business-level outcomes only.

## Learning boundary

Forecast-versus-actual evaluation remains descriptive. Memory records can preserve approved decisions and outcomes for later review, but no model training, autonomous preference inference or policy mutation is enabled.
