import type { TenantId } from "../../ai-business-director-core/src/contracts";
import type { KeywordRecord, PageCandidate } from "./semantic-engine";

export interface SeoResearchRequest {
  tenantId: TenantId;
  property: string;
  country?: string;
  language?: string;
  startDate: string;
  endDate: string;
}
export interface SearchPerformanceRecord {
  query: string; page: string; clicks: number; impressions: number; ctr: number;
  averagePosition: number; observedAt: string; source: string;
}
export interface SearchPerformanceSource {
  readonly provider: string;
  fetchPerformance(request: SeoResearchRequest): Promise<SearchPerformanceRecord[]>;
}
export interface KeywordResearchSource {
  readonly provider: string;
  fetchKeywords(request: SeoResearchRequest): Promise<KeywordRecord[]>;
}
export interface SiteInventorySource {
  readonly provider: string;
  crawlPages(request: SeoResearchRequest): Promise<PageCandidate[]>;
}
export interface SeoResearchSourceRegistry {
  keywordSources(tenantId: TenantId): Promise<KeywordResearchSource[]>;
  performanceSources(tenantId: TenantId): Promise<SearchPerformanceSource[]>;
  siteInventory(tenantId: TenantId): Promise<SiteInventorySource | undefined>;
}
export interface SeoResearchSnapshot {
  tenantId: TenantId;
  property: string;
  collectedAt: string;
  keywordRecords: KeywordRecord[];
  performanceRecords: SearchPerformanceRecord[];
  pages: PageCandidate[];
  sourceStatus: Array<{
    provider: string;
    kind: "keywords" | "performance" | "site_inventory";
    status: "success" | "partial" | "unavailable";
    recordCount: number;
    safeMessage?: string;
  }>;
}
/** Adapters enforce tenant/integration binding, least-privilege scopes, quotas and vault access. DTOs never carry tokens. */
