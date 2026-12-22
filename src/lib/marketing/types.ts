export type MarketingPeriod = "7d" | "30d" | "90d";
export type SourceStatus = "ok" | "empty" | "partial" | "not-configured" | "error";
export type RecommendationStatus = "new" | "in-progress" | "done" | "dismissed";

export interface PeriodInfo {
  key: MarketingPeriod;
  currentStart: string;
  currentEnd: string;
  previousStart: string;
  previousEnd: string;
}

export interface SourceState {
  id: string;
  label: string;
  status: SourceStatus;
  message?: string;
  updatedAt?: string;
}

export interface MetricValue {
  current: number | null;
  previous: number | null;
  changePct: number | null;
}

export interface Insight {
  kind: "positive" | "negative" | "neutral" | "opportunity";
  title: string;
  detail: string;
  href?: string;
}

export interface TrafficSourceRow {
  source: string;
  visits: number;
  previousVisits: number | null;
  changePct: number | null;
}

export interface ConversionMetrics {
  phoneClicks: MetricValue;
  formSubmits: MetricValue;
  bookingsCreated: MetricValue;
  paymentsCreated: MetricValue;
  paymentsSucceeded: MetricValue;
}

export interface GeoSummary {
  checks: number;
  queries: number;
  siteMentionRate: number | null;
  siteLinkRate: number | null;
  sourcePages: number;
  lastCheckedAt: string | null;
}

export interface OverviewData {
  period: PeriodInfo;
  sources: SourceState[];
  metrics: {
    visits: MetricValue;
    users: MetricValue;
    pageviews: MetricValue;
    searchVisits: MetricValue;
    directVisits: MetricValue;
    socialVisits: MetricValue;
    adVisits: MetricValue;
  };
  trafficSources: TrafficSourceRow[];
  conversions: ConversionMetrics;
  insights: Insight[];
  geo: GeoSummary;
}

export interface SearchQueryRow {
  phrase: string;
  source: "metrika" | "google-search-console" | "yandex-webmaster";
  visits: number | null;
  previousVisits: number | null;
  impressions: number | null;
  clicks: number | null;
  ctr: number | null;
  position: number | null;
  landingPage: string | null;
}

export interface PageRow {
  url: string;
  type: "home" | "service" | "article" | "blog" | "legal" | "other";
  visits: number | null;
  previousVisits: number | null;
  searchVisits: number | null;
  changePct: number | null;
  conversions: number | null;
  topQueries: string[];
  updatedAt: string | null;
}

export interface SeoIssue {
  id: string;
  url: string;
  title: string;
  description: string;
  severity: "critical" | "high" | "medium" | "low";
  impact: string;
  recommendation: string;
  status: RecommendationStatus;
}

export interface Recommendation {
  id: string;
  kind: "seo" | "content" | "geo" | "traffic" | "conversion";
  title: string;
  reason: string;
  href?: string;
  expectedEffect: string;
  priority: "high" | "medium" | "low";
  status: RecommendationStatus;
}

export interface SeoData {
  period: PeriodInfo;
  sources: SourceState[];
  queries: SearchQueryRow[];
  pages: PageRow[];
  issues: SeoIssue[];
  recommendations: Recommendation[];
}

export interface ContentRow {
  slug: string;
  title: string;
  url: string;
  status: "published" | "draft";
  publishedAt: string | null;
  updatedAt: string | null;
  keywords: string[];
  visits: number | null;
  searchVisits: number | null;
  conversions: number | null;
  relatedServices: string[];
}

export interface ContentOpportunity {
  id: string;
  topic: string;
  reason: string;
  kind: "new-article" | "update-article" | "internal-links" | "service-page";
  href?: string;
  visits?: number;
}

export interface EditorialItem {
  id: string;
  topic: string;
  plannedDate: string;
  status: "planned" | "draft" | "review" | "published";
  draftId?: string;
  notes?: string;
}

export interface ContentData {
  period: PeriodInfo;
  sources: SourceState[];
  articles: ContentRow[];
  opportunities: ContentOpportunity[];
  editorialPlan: EditorialItem[];
}

export interface CampaignRow {
  id: string;
  name: string;
  cost: number | null;
  impressions: number | null;
  clicks: number | null;
  ctr: number | null;
  cpc: number | null;
  conversions: number | null;
  cpa: number | null;
}

export interface AdsData {
  period: PeriodInfo;
  sources: SourceState[];
  campaigns: CampaignRow[];
  totals: Omit<CampaignRow, "id" | "name"> | null;
  message: string;
}

export interface StoredConversionData {
  period: PeriodInfo;
  sources: SourceState[];
  conversions: ConversionMetrics;
  storedRecords: {
    bookings: number | null;
    paid: number | null;
    paymentStates: number | null;
  };
  funnel: {
    requestsCreated: number | null;
    bookingsCreated: number | null;
    contacted: number | null;
    confirmed: number | null;
    consultationsCompleted: number | null;
    noShows: number | null;
    cancelled: number | null;
    paymentsSucceeded: number | null;
    refunds: number | null;
    revenueRub: number | null;
  };
  attribution: {
    configured: boolean;
    message: string;
    rows: Array<{ source: string; landingPage: string; requests: number; bookings: number; paid: number; revenueRub: number | null }>;
  };
  notes: string[];
}

export interface IntegrationState {
  id: string;
  label: string;
  status: SourceStatus;
  message: string;
  capabilities: string[];
}

export interface IntegrationsData {
  generatedAt: string;
  integrations: IntegrationState[];
}

export interface GeoCheck {
  id: string;
  checkedAt: string;
  provider: "chatgpt" | "gemini" | "perplexity" | "google-ai" | "alice" | "other";
  query: string;
  siteMentioned: boolean;
  doctorMentioned: boolean;
  siteLinked: boolean;
  sourceUrls: string[];
  competingSources: string[];
  accuracy: "correct" | "partial" | "incorrect" | "not-mentioned";
  notes?: string;
}

export interface GeoPageAudit {
  url: string;
  status: "ok" | "error";
  hasClearAnswer: boolean | null;
  hasAuthor: boolean | null;
  hasDates: boolean | null;
  hasSources: boolean | null;
  hasStructuredData: boolean | null;
  issues: string[];
}

export interface GeoData {
  generatedAt: string;
  sources: SourceState[];
  summary: GeoSummary;
  checks: GeoCheck[];
  audits: GeoPageAudit[];
  controlQueries: string[];
  recommendations: Recommendation[];
}

export interface ApiError {
  error: string;
  details?: string;
}
