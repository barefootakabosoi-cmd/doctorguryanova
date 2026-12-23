# Business Economics Engine

## Purpose
The Economics Engine provides deterministic calculations for the Commercial Director and Strategy Engine. It uses integer minor currency units and explicitly represents unavailable values.

## Metrics
- Gross profit = revenue − cost of goods, or a separately verified gross-profit input.
- Gross margin = gross profit / revenue.
- Net operating result = gross profit − operating costs.
- ROAS = explicitly attributed revenue / advertising spend. This is not ROMI; it depends on the owner-supplied attribution model and does not prove causality.
- CAC = advertising spend / new customers.
- Cost per conversion = advertising spend / attributable conversions.
- Incremental net impact = expected incremental revenue − expected incremental costs.

## Guardrails
- Floating-point money, negative money, malformed currency codes, and mixed currencies are rejected.
- Currency conversion requires an explicit conversion record outside this package.
- Missing source metrics and zero denominators produce unavailable metrics, not zero.
- ROAS is only a ratio of supplied revenue and spend; it does not prove that ads caused the revenue.
- The package does not invent revenue, margin, conversion, or customer counts.

## Boundaries
The host must supply trusted, period-aligned source data with provenance and accounting definitions. This module is not an accounting ledger, tax calculation, or financial advice engine.
