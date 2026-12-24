import type { TenantId } from "../../ai-business-director-core/src/contracts";
import type { BusinessProfile } from "../../ai-business-director-business-profile/src/business-profile";
import type { DomainPack } from "../../ai-business-director-domain-packs/src/domain-pack";

export type DiscoveryInputStatus = "available" | "missing" | "stale" | "blocked_by_permission" | "unsupported";
export interface DiscoverySourceDefinition {
  provider: string;
  capability: string;
  inputKeys: readonly string[];
  requiredScopes: readonly string[];
  /** Maximum age of an input observation before it is considered stale. */
  maxAgeHours: number;
}
export interface DiscoveryConnectionSnapshot {
  tenantId: TenantId;
  integrationId: string;
  provider: string;
  status: "connected" | "degraded" | "disconnected" | "reauthorization_required";
  grantedScopes: readonly string[];
  capabilities: readonly string[];
}
export interface DiscoveryInputObservation {
  tenantId: TenantId;
  inputKey: string;
  provider: string;
  observedAt: string;
  reference?: string;
}
export interface DiscoveryInputAssessment {
  inputKey: string;
  metricKeys: string[];
  status: DiscoveryInputStatus;
  reason: string;
  recommendedProviders: string[];
  requiredCapabilities: string[];
  lastObservedAt?: string;
}
export interface DiscoveryPlan {
  tenantId: TenantId;
  domainPackId: string;
  generatedAt: string;
  coverage: { totalInputs: number; available: number; missing: number; stale: number; blockedByPermission: number; unsupported: number };
  inputs: DiscoveryInputAssessment[];
  nextSteps: string[];
}
function validDate(value: string): boolean {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(value);
}
function ageHours(observedAt: string, now: string): number {
  return (Date.parse(now) - Date.parse(observedAt)) / 3_600_000;
}

/**
 * Produces a read-only, tenant-scoped data acquisition plan.
 * It never resolves credentials, contacts providers, or creates actions.
 */
export function buildDiscoveryPlan(input: {
  tenantId: TenantId;
  profile: BusinessProfile;
  domainPack: DomainPack;
  generatedAt: string;
  sources: readonly DiscoverySourceDefinition[];
  connections: readonly DiscoveryConnectionSnapshot[];
  observations: readonly DiscoveryInputObservation[];
  ownerGrantedReadCapabilities: readonly string[];
  metricKeys?: readonly string[];
}): DiscoveryPlan {
  if (!validDate(input.generatedAt)) throw new Error("Discovery plan timestamp must be a valid UTC ISO timestamp.");
  if (input.profile.tenantId !== input.tenantId) throw new Error("Cross-tenant business profile rejected.");
  if (input.connections.some((item) => item.tenantId !== input.tenantId) ||
      input.observations.some((item) => item.tenantId !== input.tenantId)) {
    throw new Error("Cross-tenant discovery data rejected.");
  }
  if (input.domainPack.supportedBusinessModels.length &&
      !input.domainPack.supportedBusinessModels.includes(input.profile.identity.businessModel)) {
    throw new Error("Domain pack does not support this business model.");
  }
  for (const source of input.sources) {
    if (!source.provider.trim() || !source.capability.trim() || !source.inputKeys.length ||
        source.inputKeys.some((key) => !key.trim()) ||
        !Number.isFinite(source.maxAgeHours) || source.maxAgeHours <= 0 ||
        source.requiredScopes.some((scope) => !scope.trim())) {
      throw new Error("Discovery source definitions must be complete and use a positive freshness window.");
    }
  }
  for (const observation of input.observations) {
    if (!observation.inputKey.trim() || !observation.provider.trim() || !validDate(observation.observedAt) ||
        Date.parse(observation.observedAt) > Date.parse(input.generatedAt)) {
      throw new Error("Discovery input observations must have valid, non-future timestamps.");
    }
  }

  const requestedMetrics = input.metricKeys?.length
    ? [...new Set(input.metricKeys)]
    : input.profile.goals.length
      ? [...new Set(input.profile.goals.map((goal) => goal.metricKey))]
      : input.domainPack.metrics.map((metric) => metric.key);
  const metricByKey = new Map(input.domainPack.metrics.map((metric) => [metric.key, metric]));
  for (const key of requestedMetrics) {
    if (!metricByKey.has(key)) throw new Error("Discovery requested an unknown domain metric: " + key);
  }

  const inputMetrics = new Map<string, Set<string>>();
  for (const metricKey of requestedMetrics) {
    for (const inputKey of metricByKey.get(metricKey)!.requiredInputs) {
      const keys = inputMetrics.get(inputKey) ?? new Set<string>();
      keys.add(metricKey);
      inputMetrics.set(inputKey, keys);
    }
  }

  const assessments: DiscoveryInputAssessment[] = [...inputMetrics.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([inputKey, metricSet]) => {
    const definitions = input.sources.filter((source) => source.inputKeys.includes(inputKey));
    const metricKeys = [...metricSet].sort();
    if (!definitions.length) {
      return { inputKey, metricKeys, status: "unsupported", reason: "No registered connector capability can supply this input.", recommendedProviders: [], requiredCapabilities: [] };
    }

    const candidateStates = definitions.map((definition) => {
      const connection = input.connections.find((item) => item.provider === definition.provider && item.status === "connected");
      const providerCapabilityGranted = connection?.capabilities.includes(definition.capability) ?? false;
      const granted = input.ownerGrantedReadCapabilities.includes(definition.capability);
      const scopesPresent = connection && definition.requiredScopes.every((scope) => connection.grantedScopes.includes(scope));
      const observations = input.observations.filter((item) => item.inputKey === inputKey && item.provider === definition.provider)
        .sort((a, b) => b.observedAt.localeCompare(a.observedAt));
      const latest = observations[0];
      const fresh = latest && ageHours(latest.observedAt, input.generatedAt) <= definition.maxAgeHours;
      return { definition, connection, providerCapabilityGranted, granted, scopesPresent, latest, fresh };
    });

    const available = candidateStates.find((item) => item.connection && item.providerCapabilityGranted && item.granted && item.scopesPresent && item.latest && item.fresh);
    if (available) {
      return { inputKey, metricKeys, status: "available" as const, reason: "A connected source has the required read capability, scopes and a fresh observation.",
        recommendedProviders: [available.definition.provider], requiredCapabilities: [available.definition.capability], lastObservedAt: available.latest!.observedAt };
    }
    const stale = candidateStates.filter((item) => item.connection && item.providerCapabilityGranted && item.granted && item.scopesPresent && item.latest)
      .sort((a, b) => b.latest!.observedAt.localeCompare(a.latest!.observedAt))[0];
    if (stale) {
      return { inputKey, metricKeys, status: "stale" as const, reason: "The latest available observation exceeds the source freshness window.",
        recommendedProviders: [stale.definition.provider], requiredCapabilities: [stale.definition.capability], lastObservedAt: stale.latest!.observedAt };
    }
    const blocked = candidateStates.filter((item) => item.connection && (!item.providerCapabilityGranted || !item.granted || !item.scopesPresent));
    if (blocked.length) {
      return { inputKey, metricKeys, status: "blocked_by_permission" as const,
        reason: "A source is connected, but provider capability, owner-granted read capability or required provider scopes are missing.",
        recommendedProviders: [...new Set(blocked.map((item) => item.definition.provider))].sort(),
        requiredCapabilities: [...new Set(blocked.map((item) => item.definition.capability))].sort() };
    }
    const providers = [...new Set(definitions.map((item) => item.provider))].sort();
    return { inputKey, metricKeys, status: "missing" as const,
      reason: "A compatible source is known, but no connected and authorized integration currently supplies this input.",
      recommendedProviders: providers, requiredCapabilities: [...new Set(definitions.map((item) => item.capability))].sort() };
  });

  const coverage = {
    totalInputs: assessments.length,
    available: assessments.filter((item) => item.status === "available").length,
    missing: assessments.filter((item) => item.status === "missing").length,
    stale: assessments.filter((item) => item.status === "stale").length,
    blockedByPermission: assessments.filter((item) => item.status === "blocked_by_permission").length,
    unsupported: assessments.filter((item) => item.status === "unsupported").length,
  };
  const nextSteps: string[] = [];
  if (coverage.missing) nextSteps.push("Connect an owner-approved provider for missing business inputs.");
  if (coverage.blockedByPermission) nextSteps.push("Review least-privilege read scopes and explicitly grant the required capabilities.");
  if (coverage.stale) nextSteps.push("Refresh stale source data before using affected metrics for decisions.");
  if (coverage.unsupported) nextSteps.push("Register a vetted connector or mark unsupported inputs as known unknowns.");
  if (!nextSteps.length) nextSteps.push("Review the evidence and metric definitions before creating any business proposal.");
  return { tenantId: input.tenantId, domainPackId: input.domainPack.id, generatedAt: input.generatedAt, coverage, inputs: assessments, nextSteps };
}
