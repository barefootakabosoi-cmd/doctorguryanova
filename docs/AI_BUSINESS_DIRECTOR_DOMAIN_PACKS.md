# Domain Packs SDK

Domain Packs add vertical-specific metrics, capabilities and constraints without
forking the AI Business Director core. A pack is versioned and declares the
business models it supports.

The initial examples are Restaurant Operations and Events & Ticketing. Their
metric definitions include required inputs and methodology notes to prevent
misleading comparisons. For example, average check needs covers and net sales;
ticket sell-through needs saleable inventory and confirmed sales.

Capabilities describe the operation mode, risk, reversibility and approval
requirement. Every write, financial, publish or admin capability must require
owner approval by default. A successful integration connection does not grant
these capabilities; tenant permissions and provider scopes remain separate.

These packs are schemas and business semantics only. They do not claim a live
connection to Yandex Business, a POS, CRM or ticketing provider. Provider adapters
must be implemented and verified separately. The ticketing provider remains the
source of truth for inventory and orders.
