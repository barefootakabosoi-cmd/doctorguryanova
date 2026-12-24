import { describe, expect, it } from "vitest";
import { eventsTicketingDomainPack, restaurantDomainPack, validateDomainPack } from "../packages/ai-business-director-domain-packs/src";
describe("Domain Pack SDK", () => {
  it("validates the restaurant and events packs", () => {
    expect(validateDomainPack(restaurantDomainPack)).toBe(restaurantDomainPack);
    expect(validateDomainPack(eventsTicketingDomainPack)).toBe(eventsTicketingDomainPack);
  });
  it("requires owner approval for every mutating or financial capability", () => {
    const unsafe = { ...restaurantDomainPack, capabilities: restaurantDomainPack.capabilities.map((item) => item.key === "restaurant.price.edit" ? { ...item, requiresOwnerApproval: false } : item) };
    expect(() => validateDomainPack(unsafe)).toThrow(/owner approval/);
  });
  it("rejects duplicate metrics and unsafe low-risk financial capabilities", () => {
    const duplicate = { ...restaurantDomainPack, metrics: [...restaurantDomainPack.metrics, restaurantDomainPack.metrics[0]] };
    expect(() => validateDomainPack(duplicate)).toThrow(/unique/);
    const unsafe = { ...eventsTicketingDomainPack, capabilities: eventsTicketingDomainPack.capabilities.map((item) => item.key === "ticketing.refund.issue" ? { ...item, risk: "low" as const } : item) };
    expect(() => validateDomainPack(unsafe)).toThrow(/low risk/);
  });
});
