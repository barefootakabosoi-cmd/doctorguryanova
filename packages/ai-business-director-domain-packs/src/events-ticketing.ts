import type { DomainPack } from "./domain-pack";
export const eventsTicketingDomainPack: DomainPack = {
  id: "events-ticketing", version: "1.0.0", displayName: "Events & Ticketing",
  supportedBusinessModels: ["events"],
  metrics: [
    { key: "tickets_sold", name: "Tickets sold", unit: "tickets/period", direction: "higher_is_better", description: "Confirmed paid tickets net of cancellations and refunds, under a stated rule.", requiredInputs: ["confirmed_ticket_count", "cancellation_and_refund_policy", "period"] },
    { key: "sell_through_rate", name: "Sell-through rate", unit: "%", direction: "higher_is_better", description: "Tickets sold divided by saleable inventory; reserved and blocked seats are treated consistently.", requiredInputs: ["tickets_sold", "saleable_inventory"] },
    { key: "sales_velocity", name: "Sales velocity", unit: "tickets/day", direction: "higher_is_better", description: "Net ticket sales over a defined comparable time window.", requiredInputs: ["net_ticket_sales", "period_days"] },
    { key: "refund_rate", name: "Refund rate", unit: "%", direction: "lower_is_better", description: "Refunded tickets divided by paid tickets for a defined cohort.", requiredInputs: ["refunded_tickets", "paid_tickets", "cohort_period"] },
    { key: "ticket_revenue", name: "Ticket revenue", unit: "currency/period", direction: "higher_is_better", description: "Recognized ticket revenue after documented refund and fee treatment.", requiredInputs: ["recognized_revenue", "currency", "accounting_method"] },
    { key: "acquisition_cost_per_ticket", name: "Acquisition cost per ticket", unit: "currency/ticket", direction: "lower_is_better", description: "Attributable acquisition spend divided by attributable net ticket sales.", requiredInputs: ["attributable_spend", "attributable_net_sales", "attribution_method"] },
  ],
  capabilities: [
    { key: "ticketing.inventory.read", name: "Read ticket inventory", mode: "read", risk: "low", description: "Read saleable, reserved and sold ticket counts.", requiresOwnerApproval: false, reversible: true },
    { key: "ticketing.sales.read", name: "Read ticket sales", mode: "read", risk: "low", description: "Read sales and refund summaries.", requiresOwnerApproval: false, reversible: true },
    { key: "ticketing.price.edit", name: "Change ticket prices", mode: "financial", risk: "critical", description: "Change ticket category prices.", requiresOwnerApproval: true, reversible: "depends" },
    { key: "ticketing.quota.edit", name: "Change ticket quotas", mode: "write", risk: "critical", description: "Change category inventory or saleable quotas.", requiresOwnerApproval: true, reversible: "depends" },
    { key: "ticketing.refund.issue", name: "Issue ticket refunds", mode: "financial", risk: "critical", description: "Issue a refund through the authoritative ticketing provider.", requiresOwnerApproval: true, reversible: false },
    { key: "ticketing.sales.pause", name: "Pause ticket sales", mode: "write", risk: "high", description: "Pause or resume ticket sales.", requiresOwnerApproval: true, reversible: true },
  ],
  constraints: [
    { key: "inventory_authority", description: "The ticketing platform is the source of truth for inventory and orders.", hardByDefault: true },
    { key: "overselling", description: "Inventory changes must be reconciled and must never permit overselling.", hardByDefault: true },
    { key: "refunds", description: "Refunds, cancellations and chargebacks require separate explicit permissions and reconciliation.", hardByDefault: true },
  ],
};
