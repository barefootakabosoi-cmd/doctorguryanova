import type { BusinessModel } from "../../ai-business-director-business-profile/src/business-profile";

export type DomainOperationMode = "read" | "write" | "financial" | "publish" | "admin";
export type DomainRisk = "low" | "moderate" | "high" | "critical";
export interface DomainMetric {
  key: string;
  name: string;
  unit: string;
  direction: "higher_is_better" | "lower_is_better" | "neutral";
  description: string;
  requiredInputs: string[];
}
export interface DomainCapability {
  key: string;
  name: string;
  mode: DomainOperationMode;
  risk: DomainRisk;
  description: string;
  /** Mutating or financial capabilities default to owner approval. */
  requiresOwnerApproval: boolean;
  reversible: boolean | "depends";
}
export interface DomainPack {
  id: string;
  version: string;
  displayName: string;
  supportedBusinessModels: BusinessModel[];
  metrics: DomainMetric[];
  capabilities: DomainCapability[];
  constraints: Array<{ key: string; description: string; hardByDefault: boolean }>;
}
export function validateDomainPack(pack: DomainPack): DomainPack {
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(pack.id) || !/^\d+\.\d+\.\d+$/.test(pack.version) || !pack.displayName.trim()) throw new Error("Domain pack identity and semantic version are required.");
  const unique = (values: string[], label: string) => {
    if (values.some((value) => !value.trim()) || new Set(values).size !== values.length) throw new Error("Domain pack " + label + " must be unique and non-empty.");
  };
  unique(pack.metrics.map((metric) => metric.key), "metric keys");
  unique(pack.capabilities.map((capability) => capability.key), "capability keys");
  unique(pack.constraints.map((constraint) => constraint.key), "constraint keys");
  for (const capability of pack.capabilities) {
    if (capability.mode !== "read" && !capability.requiresOwnerApproval) throw new Error("Mutating capabilities must require owner approval by default: " + capability.key);
    if ((capability.mode === "financial" || capability.mode === "admin") && capability.risk === "low") throw new Error("Financial and admin capabilities cannot be classified as low risk by default.");
  }
  for (const metric of pack.metrics) {
    if (!metric.name.trim() || !metric.unit.trim() || !metric.description.trim() || metric.requiredInputs.some((input) => !input.trim())) throw new Error("Domain metric metadata is incomplete: " + metric.key);
  }
  return pack;
}
