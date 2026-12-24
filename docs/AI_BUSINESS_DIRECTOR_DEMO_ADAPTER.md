# Demo Ads Adapter

This adapter is a deterministic simulator for development and contract tests only.

- It does not make network requests.
- It does not connect to Yandex Direct or any advertising account.
- It never creates, edits, pauses, or spends money on real campaigns.
- It accepts only the explicit operation allowlist: list_campaigns, create_campaign, update_campaign, pause_campaign.
- Results are marked [DEMO ONLY] and report zero actual cost.
- Idempotency records are isolated by tenant.

The demo adapter is useful for exercising the Integration Hub and Action Dispatcher end-to-end before a real provider adapter is introduced. It does not bypass the Permission Engine, owner approval, tenant execution kill switch, or budget reservation requirements.

Never register this adapter as a production integration or present simulated results as provider-confirmed activity.
