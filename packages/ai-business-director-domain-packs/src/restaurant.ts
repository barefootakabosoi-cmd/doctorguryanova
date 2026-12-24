import type { DomainPack } from "./domain-pack";
export const restaurantDomainPack: DomainPack = {
  id: "restaurant-operations", version: "1.0.0", displayName: "Restaurant Operations",
  supportedBusinessModels: ["restaurant"],
  metrics: [
    { key: "covers", name: "Guests served", unit: "guests/period", direction: "higher_is_better", description: "Number of guests served in a comparable period.", requiredInputs: ["completed_orders_or_covers", "period"] },
    { key: "average_check", name: "Average check", unit: "currency/guest", direction: "higher_is_better", description: "Net sales divided by served guests; tax and service-charge treatment must be consistent.", requiredInputs: ["net_sales", "covers", "currency"] },
    { key: "table_turnover", name: "Table turns", unit: "turns/table/period", direction: "higher_is_better", description: "Completed seated parties per available table over a defined period.", requiredInputs: ["completed_seatings", "available_tables", "period"] },
    { key: "food_cost_ratio", name: "Food cost ratio", unit: "%", direction: "lower_is_better", description: "Ingredient cost divided by the matching food revenue under a documented accounting method.", requiredInputs: ["ingredient_cost", "food_revenue", "accounting_method"] },
    { key: "labor_cost_ratio", name: "Labor cost ratio", unit: "%", direction: "lower_is_better", description: "Labor cost divided by comparable net sales.", requiredInputs: ["labor_cost", "net_sales", "period"] },
    { key: "reservation_no_show_rate", name: "Reservation no-show rate", unit: "%", direction: "lower_is_better", description: "No-show reservations divided by confirmed reservations.", requiredInputs: ["no_show_count", "confirmed_reservations"] },
    { key: "capacity_utilization", name: "Capacity utilization", unit: "%", direction: "higher_is_better", description: "Used guest capacity divided by available capacity; peak/off-peak periods must be separated.", requiredInputs: ["used_capacity", "available_capacity", "period"] },
  ],
  capabilities: [
    { key: "restaurant.orders.read", name: "Read order summaries", mode: "read", risk: "low", description: "Read aggregate order and sales data.", requiresOwnerApproval: false, reversible: true },
    { key: "restaurant.menu.read", name: "Read menu", mode: "read", risk: "low", description: "Read menu items and prices.", requiresOwnerApproval: false, reversible: true },
    { key: "restaurant.menu.edit", name: "Edit menu", mode: "write", risk: "high", description: "Change menu content or item availability.", requiresOwnerApproval: true, reversible: "depends" },
    { key: "restaurant.price.edit", name: "Change prices", mode: "financial", risk: "critical", description: "Change menu prices or surcharges.", requiresOwnerApproval: true, reversible: "depends" },
    { key: "restaurant.reservations.manage", name: "Manage reservations", mode: "write", risk: "high", description: "Create, amend or cancel reservations.", requiresOwnerApproval: true, reversible: "depends" },
  ],
  constraints: [
    { key: "food_safety", description: "Food safety and allergen declarations must not be changed without authorized human review.", hardByDefault: true },
    { key: "price_transparency", description: "Displayed prices, taxes, service charges and promotions must remain legally transparent.", hardByDefault: true },
    { key: "capacity", description: "Do not oversell seating or accept reservations beyond verified service capacity.", hardByDefault: true },
  ],
};
