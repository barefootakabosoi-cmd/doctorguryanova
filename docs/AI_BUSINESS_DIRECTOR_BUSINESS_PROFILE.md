# Business Profile v1

The Business Profile is the tenant-scoped, versioned description of one business.
It is domain-neutral; vertical-specific terminology and workflows belong in Domain Packs.

## Contents
- Identity, industry, business model, websites and physical locations.
- Offerings (products, services, tickets, subscriptions), prices and optional unit costs.
- Sales channels and customer segments.
- Metric definitions with units, direction and optional methodology.
- Time-bounded metric observations with source, observation time and confidence.
- Owner-defined goals with target, deadline, priority and rationale.
- Hard and soft constraints with provenance.
- Explicit known unknowns and profile review timestamp.

## Data quality
Every observation carries provenance. Metric observations refer to a declared metric,
have a valid period and finite numeric value. Money uses integer minor units and ISO
currency codes. Offering prices and unit costs must match the reporting currency.
Missing unit cost is unknown, never zero. Duplicate identifiers and impossible dates
are rejected. Freshness-aware lookup excludes expired observations.

The profile does not infer zero revenue, zero costs, conversion, margin, demand,
capacity or customer counts when data is absent. Known unknowns are explicit gaps
to investigate.

## Tenant boundary
Every profile has one tenant ID. Persistence and retrieval must enforce tenant
membership in the trusted server/database layer; a tenant ID supplied by a browser
or model is not authorization. This package validates structure, not access rights.

## Domain packs
Domain packs may extend this neutral profile through separately versioned extensions.
They must not redefine core money, provenance, metric or tenant semantics. Examples
include restaurant covers/table turns, e-commerce returns/inventory, or event
ticket inventory and sell-through.
