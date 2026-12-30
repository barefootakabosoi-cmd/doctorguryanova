import { describe, expect, it } from "vitest";
import { getIntegrationDefinition, listIntegrationDefinitions } from "../packages/ai-business-director-integration-lifecycle/src/registry";

describe("canonical integration registry", () => {
  it("contains the core owner-connectable marketing integrations", () => {
    for (const provider of [
      "yandex_metrika", "yandex_webmaster", "yandex_direct",
      "yandex_wordstat", "google_search_console", "google_analytics",
    ]) {
      expect(getIntegrationDefinition(provider)).toBeDefined();
    }
  });

  it("keeps advertising integrations read-only and without external side effects by default", () => {
    for (const provider of ["yandex_direct", "yandex_wordstat"]) {
      const definition = getIntegrationDefinition(provider);
      expect(definition?.readOnlyByDefault).toBe(true);
      expect(definition?.externalSideEffects).toBe(false);
      expect(definition?.capabilities.every(capability => capability.endsWith(".read"))).toBe(true);
    }
  });

  it("does not expose secret values in setup metadata", () => {
    const definitions = listIntegrationDefinitions();
    expect(definitions.length).toBeGreaterThanOrEqual(10);
    for (const definition of definitions) {
      for (const field of definition.fields) {
        expect(field).not.toHaveProperty("value");
        expect(field).not.toHaveProperty("defaultValue");
      }
    }
  });
});
