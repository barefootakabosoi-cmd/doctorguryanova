# ADR-001: Persistence and tenant boundary

Status: Proposed for review  
Date: 2026-12-23

## Decision

Use PostgreSQL as the authoritative transactional store for tenant-owned business state, approvals, permissions, budgets, actions, executions, forecasts, results, memory metadata, and audit events.

Use Redis only for ephemeral coordination where appropriate: short-lived locks, rate limits, cache, and queue acceleration. Redis is not the source of truth for approvals, money, or execution state.

The domain core remains framework- and provider-agnostic. Persistence is accessed through ports/interfaces; Next.js routes and Vercel are deployment adapters, not dependencies of the core.

## Tenant isolation

- Every tenant-owned row carries tenant_id.
- Composite foreign keys include tenant_id to prevent cross-tenant references.
- PostgreSQL Row Level Security is enabled and forced for tenant-owned tables.
- A trusted server-side auth layer validates membership and sets transaction-local app.tenant_id.
- Runtime database roles must not own protected tables and must not have BYPASSRLS.
- Never trust tenant_id supplied by the browser without verifying membership.
- Cross-tenant portfolio operations require explicit owner-to-tenant membership and are orchestrated through separately authorized tenant contexts.

## Money and budgets

Money is integer minor units plus ISO currency. Budget reservation and action authorization must be atomic in one database transaction, using row locks or a conditional update to prevent concurrent overspend. The illustrative policy evaluator is not a substitute for transactional budget reservation.

Migration 002 adds tenant-scoped reservations and an append-only budget ledger. A reservation must be idempotent and created with its ledger entry in one transaction. Settlement/release must likewise append a ledger event and update the budget aggregate atomically. Active reservations count against available budget even before money is spent. The ledger and audit events reject UPDATE/DELETE at the database layer; runtime grants should also be INSERT/SELECT only. Tenant rows are RLS-protected; provisioning requires a trusted server-side bootstrap path.

## Execution

An action is persisted before provider execution. Use tenant-scoped idempotency keys and unique constraints. The trusted infrastructure layer computes and persists a SHA-256 fingerprint of the canonical action payload; owner approval must bind both the action ID and that exact fingerprint. Any parameter change creates a new fingerprint and invalidates the prior approval. Persist provider request identifiers and verification results. Retry only when the adapter declares retry safety. Irreversible actions require a separately defined compensation or explicit owner approval.

## Audit

Audit events are append-only for runtime roles. Never store access tokens, raw credential payloads, sensitive medical details, or full customer records in audit summaries.

## Migration

The current doctorguryanova pilot uses app-specific Redis and Next.js route handlers. Do not switch production persistence in this phase. First validate schema, contracts, RLS behavior, and adapter boundaries in an isolated environment. Extract to a standalone repository only after the pilot adapter can run against the same contracts.
