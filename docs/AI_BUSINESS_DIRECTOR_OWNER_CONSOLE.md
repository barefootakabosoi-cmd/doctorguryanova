# Owner Console — read-model contract

## Purpose
The Owner Console package provides a framework-neutral, mobile-friendly projection for the future owner interface. It combines already-authorized tenant-scoped records into a concise operational overview.

## Included
- prioritized open opportunities;
- proposals awaiting owner approval;
- recent execution history and failures;
- integration health;
- budget remaining and overcommitment;
- unresolved alerts;
- data-quality warnings;
- safe redaction of common credential patterns in execution summaries.

## Security boundary
This package is a pure projection layer. It does not authenticate users, select tenants, read storage, resolve credentials, approve proposals, modify policies, or execute actions. The host application must establish tenant membership and role authorization before supplying data. Every record is checked against the requested tenant; cross-tenant data causes a hard failure instead of being silently omitted.

A healthy status is not a claim that the business is performing well. It means only that this supplied operational snapshot contains no detected critical/attention conditions. Missing or malformed data is surfaced as unknown/incomplete rather than silently treated as zero.

## Deliberate limitations
- No UI framework or routes are included; the contract can be rendered by Next.js, another web app, or a mobile client.
- This is not a financial ledger. Budget values must come from the authoritative transactional budget repository.
- The projection is not a substitute for detailed audit access or approval workflows.
- Redaction is defense-in-depth, not a guarantee that arbitrary sensitive data can be safely displayed. Producers must emit safe summaries only.

## Future integration
A server-side owner API can compose these records using the authenticated tenant context, call `buildOwnerConsoleOverview`, and return the DTO to the owner UI. Approval and action endpoints must remain separate, authenticated, audited commands with CSRF protection and fresh permission checks.
