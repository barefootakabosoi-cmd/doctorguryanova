import type {
  KeywordResearchSource,
  SearchPerformanceRecord,
  SearchPerformanceSource,
  SeoResearchRequest,
  SeoResearchSnapshot,
  SeoResearchSourceRegistry,
  SiteInventorySource,
} from "./research-contracts";
import type { KeywordRecord, PageCandidate } from "./semantic-engine";

export interface SeoResearchOrchestratorDependencies {
  registry: SeoResearchSourceRegistry;
  now(): string;
}
interface SourceResult<T> {
  provider: string;
  kind: "keywords" | "performance" | "site_inventory";
  records: T[];
  status: "success" | "partial" | "unavailable";
  safeMessage?: string;
}
function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function assertRequest(request: SeoResearchRequest): void {
  if (!request.tenantId || !request.property.trim()) throw new Error("SEO research requires a tenant and property.");
  if (!validDate(request.startDate) || !validDate(request.endDate) || request.startDate > request.endDate) {
    throw new Error("SEO research date range must be valid ISO dates in ascending order.");
  }
  if (request.startDate < "2000-01-01") throw new Error("SEO research date range is outside supported bounds.");
}
function safeProvider(source: { provider: string }): string {
  return source.provider.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 60) || "unknown";
}
function withinRequestRange(observedAt: string, request: SeoResearchRequest): boolean {
  const date = observedAt.slice(0, 10);
  return validDate(date) && date >= request.startDate && date <= request.endDate;
}
function validKeyword(row: KeywordRecord): boolean {
  return Boolean(row && typeof row.id === "string" && row.id.trim() &&
    typeof row.query === "string" && row.query.trim() &&
    typeof row.source === "string" && row.source.trim() &&
    typeof row.observedAt === "string" && Number.isFinite(Date.parse(row.observedAt)) &&
    ["searchVolume", "competition", "difficulty", "conversions", "clicks", "impressions"].every((key) => {
      const value = row[key as keyof KeywordRecord];
      return value === undefined || (typeof value === "number" && Number.isFinite(value) && value >= 0);
    }));
}
function validPerformance(row: SearchPerformanceRecord): boolean {
  return Boolean(row && typeof row.query === "string" && row.query.trim() &&
    typeof row.page === "string" && row.page.trim() &&
    typeof row.source === "string" && row.source.trim() &&
    typeof row.observedAt === "string" && Number.isFinite(Date.parse(row.observedAt)) &&
    Number.isFinite(row.clicks) && row.clicks >= 0 &&
    Number.isFinite(row.impressions) && row.impressions >= 0 &&
    Number.isFinite(row.ctr) && row.ctr >= 0 && row.ctr <= 1 &&
    Number.isFinite(row.averagePosition) && row.averagePosition > 0 &&
    row.clicks <= row.impressions);
}
function validPage(page: PageCandidate): boolean {
  if (!page || typeof page.url !== "string" || !page.url.trim()) return false;
  try {
    const url = new URL(page.url);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return page.url.startsWith("/") && !page.url.startsWith("//") && !/[\u0000-\u0020]/.test(page.url);
  }
}
function filterResult<T>(
  provider: string,
  kind: SourceResult<T>["kind"],
  records: unknown,
  validator: (row: T) => boolean,
): SourceResult<T> {
  if (!Array.isArray(records)) return { provider, kind, records: [], status: "unavailable", safeMessage: "Source returned an invalid response." };
  const accepted = records.filter((row): row is T => validator(row as T));
  const rejected = records.length - accepted.length;
  return {
    provider, kind, records: accepted,
    status: rejected > 0 ? "partial" : "success",
    ...(rejected > 0 ? { safeMessage: rejected + " invalid record(s) were excluded." } : {}),
  };
}
async function collectSource<T>(
  source: { provider: string },
  kind: SourceResult<T>["kind"],
  fetcher: () => Promise<unknown>,
  validator: (row: T) => boolean,
): Promise<SourceResult<T>> {
  const provider = safeProvider(source);
  try {
    return filterResult(provider, kind, await fetcher(), validator);
  } catch {
    // Do not surface arbitrary provider exceptions: they may contain credentials,
    // request headers, URLs with tokens, or private account data.
    return { provider, kind, records: [], status: "unavailable", safeMessage: "Source request failed; diagnostic details withheld." };
  }
}
async function listSources<T>(
  load: () => Promise<T[]>,
): Promise<{ sources: T[]; failed: boolean }> {
  try {
    const sources = await load();
    return { sources: Array.isArray(sources) ? sources : [], failed: !Array.isArray(sources) };
  } catch {
    return { sources: [], failed: true };
  }
}
function registryFailure(kind: SourceResult<never>["kind"]): SourceResult<never> {
  return { provider: "registry", kind, records: [], status: "unavailable", safeMessage: "Source registry could not be loaded." };
}

/**
 * Collects tenant-scoped SEO data with per-provider isolation. The registry and
 * provider adapters remain responsible for binding each source to the requested
 * tenant's integration and least-privilege credentials.
 */
export async function collectSeoResearchSnapshot(
  request: SeoResearchRequest,
  dependencies: SeoResearchOrchestratorDependencies,
): Promise<SeoResearchSnapshot> {
  assertRequest(request);
  const [keywordList, performanceList, inventory] = await Promise.all([
    listSources<KeywordResearchSource>(() => dependencies.registry.keywordSources(request.tenantId)),
    listSources<SearchPerformanceSource>(() => dependencies.registry.performanceSources(request.tenantId)),
    (async () => {
      try {
        return { source: await dependencies.registry.siteInventory(request.tenantId), failed: false };
      } catch {
        return { source: undefined, failed: true };
      }
    })(),
  ]);
  const tasks: Array<Promise<SourceResult<KeywordRecord> | SourceResult<SearchPerformanceRecord> | SourceResult<PageCandidate>>> = [];
  const keywordValidator = (row: KeywordRecord) => validKeyword(row) && withinRequestRange(row.observedAt, request);
  const performanceValidator = (row: SearchPerformanceRecord) => validPerformance(row) && withinRequestRange(row.observedAt, request);
  if (keywordList.failed) tasks.push(Promise.resolve(registryFailure("keywords")));
  else if (keywordList.sources.length === 0) tasks.push(Promise.resolve({ provider: "registry", kind: "keywords", records: [], status: "unavailable", safeMessage: "No keyword research source is connected." }));
  for (const source of keywordList.sources) tasks.push(collectSource(source, "keywords", () => source.fetchKeywords(request), keywordValidator));
  if (performanceList.failed) tasks.push(Promise.resolve(registryFailure("performance")));
  else if (performanceList.sources.length === 0) tasks.push(Promise.resolve({ provider: "registry", kind: "performance", records: [], status: "unavailable", safeMessage: "No search performance source is connected." }));
  for (const source of performanceList.sources) tasks.push(collectSource(source, "performance", () => source.fetchPerformance(request), performanceValidator));
  if (inventory.failed) tasks.push(Promise.resolve(registryFailure("site_inventory")));
  else if (!inventory.source) tasks.push(Promise.resolve({ provider: "registry", kind: "site_inventory", records: [], status: "unavailable", safeMessage: "No site inventory source is connected." }));
  else {
    const source: SiteInventorySource = inventory.source;
    tasks.push(collectSource(source, "site_inventory", () => source.crawlPages(request), validPage));
  }
  const results = await Promise.all(tasks);
  const keywordRecords = results.filter((r): r is SourceResult<KeywordRecord> => r.kind === "keywords").flatMap((r) => r.records);
  const performanceRecords = results.filter((r): r is SourceResult<SearchPerformanceRecord> => r.kind === "performance").flatMap((r) => r.records);
  const pages = results.filter((r): r is SourceResult<PageCandidate> => r.kind === "site_inventory").flatMap((r) => r.records);
  return {
    tenantId: request.tenantId,
    property: request.property,
    collectedAt: dependencies.now(),
    keywordRecords,
    performanceRecords,
    pages,
    sourceStatus: results.map(({ provider, kind, status, records, safeMessage }) => ({
      provider, kind, status, recordCount: records.length, ...(safeMessage ? { safeMessage } : {}),
    })),
  };
}
