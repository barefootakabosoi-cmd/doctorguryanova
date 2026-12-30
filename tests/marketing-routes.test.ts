import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock next/server
vi.mock("next/server", () => {
  class NextResponseMock {
    _data: unknown;
    _status: number;
    headers: Record<string, string>;
    body: string;
    constructor(body?: unknown, init?: { status?: number; headers?: Record<string, string> }) {
      this._data = body;
      this._status = init?.status ?? 200;
      this.headers = init?.headers ?? {};
      this.body = typeof body === "string" ? body : JSON.stringify(body);
    }
    static json(data: unknown, init?: { status?: number }) {
      return new NextResponseMock(data, init);
    }
  }
  class NextRequestMock {
    nextUrl: URL;
    headers: Map<string, string>;
    method: string;
    private _body: unknown;
    constructor(input: string | URL, init?: RequestInit & { body?: unknown }) {
      this.nextUrl = new URL(input.toString().startsWith("http") ? input.toString() : `http://localhost${input}`);
      this.headers = new Map(Object.entries(init?.headers || {}));
      this.method = init?.method ?? "GET";
      this._body = (init as any)?.body;
    }
    async json() { return this._body; }
  }
  return { NextResponse: NextResponseMock, NextRequest: NextRequestMock };
});

vi.mock("../src/lib/business-director/tenant-search-credentials", () => ({
  getSearchProviderCredentialAccess: vi.fn().mockResolvedValue({
    tenantId: "test-tenant",
    withGoogleSearchConsole: vi.fn().mockResolvedValue(null),
    withYandexWebmaster: vi.fn().mockResolvedValue(null),
    withYandexMetrika: vi.fn().mockResolvedValue(null),
    withYandexDirect: vi.fn().mockResolvedValue(null),
  }),
}));

vi.mock("../src/lib/preview-guard", () => ({ previewGuard: vi.fn(() => null), isPreviewDeployment: vi.fn(() => false) }));

// Mock all data modules
vi.mock("../src/lib/marketing/overview", () => ({ getOverviewData: vi.fn(), clearOverviewCache: vi.fn() }));
vi.mock("../src/lib/marketing/seo", () => ({ getSeoData: vi.fn(), clearSeoCache: vi.fn() }));
vi.mock("../src/lib/marketing/content", () => ({ getContentData: vi.fn(), clearContentCache: vi.fn(), createEditorialItem: vi.fn(), updateEditorialStatus: vi.fn() }));
vi.mock("../src/lib/marketing/ads", () => ({ getAdsData: vi.fn(), clearAdsCache: vi.fn() }));
vi.mock("../src/lib/marketing/conversions", () => ({ getConversionsData: vi.fn(), clearConversionsCache: vi.fn() }));
vi.mock("../src/lib/marketing/integrations", () => ({ getIntegrationsData: vi.fn() }));
vi.mock("../src/lib/marketing/recommendations", () => ({ getRecommendations: vi.fn(), clearRecommendationsCache: vi.fn(), saveRecommendationStatus: vi.fn() }));
vi.mock("../src/lib/marketing/export", () => ({ exportCsv: vi.fn() }));

import { GET as overviewGET, POST as overviewPOST } from "../src/app/api/marketing/overview/route";
import { GET as seoGET, POST as seoPOST } from "../src/app/api/marketing/seo/route";
import { GET as contentGET, POST as contentPOST } from "../src/app/api/marketing/content/route";
import { GET as adsGET, POST as adsPOST } from "../src/app/api/marketing/ads/route";
import { GET as convGET, POST as convPOST } from "../src/app/api/marketing/conversions/route";
import { GET as integrationsGET } from "../src/app/api/marketing/integrations/route";
import { GET as recGET, POST as recPOST, PATCH as recPATCH } from "../src/app/api/marketing/recommendations/route";
import { GET as exportGET } from "../src/app/api/marketing/export/route";
import { POST as editorialPOST, PATCH as editorialPATCH } from "../src/app/api/marketing/editorial/route";
import { POST as refreshPOST } from "../src/app/api/marketing/refresh/route";

import { getOverviewData, clearOverviewCache } from "../src/lib/marketing/overview";
import { getSeoData } from "../src/lib/marketing/seo";
import { getContentData } from "../src/lib/marketing/content";
import { getAdsData } from "../src/lib/marketing/ads";
import { getConversionsData } from "../src/lib/marketing/conversions";
import { getIntegrationsData } from "../src/lib/marketing/integrations";
import { getRecommendations, saveRecommendationStatus } from "../src/lib/marketing/recommendations";
import { exportCsv } from "../src/lib/marketing/export";
import { createEditorialItem, updateEditorialStatus } from "../src/lib/marketing/content";
import { previewGuard } from "../src/lib/preview-guard";

function mockReq(url: string, opts?: { method?: string; body?: unknown; headers?: Record<string, string> }): any {
  const u = url.startsWith("http") ? url : `http://localhost${url}`;
  const req: any = { nextUrl: new URL(u), headers: new Map(Object.entries(opts?.headers || {})), method: opts?.method ?? "GET" };
  if (opts?.body) req.json = async () => opts.body;
  return req;
}

describe("Marketing API routes", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  describe("GET /api/marketing/overview", () => {
    it("returns overview data with default period 30d", async () => {
      vi.mocked(getOverviewData).mockResolvedValue({ period: { key: "30d" }, metrics: { visits: { current: 100 } } } as any);
      const res: any = await overviewGET(mockReq("/api/marketing/overview"));
      expect(res._status).toBe(200);
      expect(getOverviewData).toHaveBeenCalledWith("30d", expect.objectContaining({ tenantId: "test-tenant" }));
    });

    it("accepts period param", async () => {
      vi.mocked(getOverviewData).mockResolvedValue({ period: { key: "7d" } } as any);
      const res: any = await overviewGET(mockReq("/api/marketing/overview?period=7d"));
      expect(res._status).toBe(200);
      expect(getOverviewData).toHaveBeenCalledWith("7d", expect.objectContaining({ tenantId: "test-tenant" }));
    });

    it("rejects invalid period with 400", async () => {
      const res: any = await overviewGET(mockReq("/api/marketing/overview?period=invalid"));
      expect(res._status).toBe(400); // invalid period is rejected before querying tenant integrations
    });

    it("handles errors with 500", async () => {
      vi.mocked(getOverviewData).mockRejectedValue(new Error("API error"));
      const res: any = await overviewGET(mockReq("/api/marketing/overview"));
      expect(res._status).toBe(500);
      expect(res._data).toHaveProperty("error");
    });
  });

  describe("GET /api/marketing/seo", () => {
    it("returns SEO data", async () => {
      vi.mocked(getSeoData).mockResolvedValue({ queries: [], pages: [], issues: [], sources: [], recommendations: [] } as any);
      const res: any = await seoGET(mockReq("/api/marketing/seo"));
      expect(res._status).toBe(200);
    });
  });

  describe("GET /api/marketing/content", () => {
    it("returns content data", async () => {
      vi.mocked(getContentData).mockResolvedValue({ articles: [], opportunities: [], editorialPlan: [] } as any);
      const res: any = await contentGET(mockReq("/api/marketing/content"));
      expect(res._status).toBe(200);
    });
  });

  describe("GET /api/marketing/ads", () => {
    it("returns ads data", async () => {
      vi.mocked(getAdsData).mockResolvedValue({ campaigns: [], message: "" } as any);
      const res: any = await adsGET(mockReq("/api/marketing/ads"));
      expect(res._status).toBe(200);
    });
  });

  describe("GET /api/marketing/conversions", () => {
    it("returns conversions data", async () => {
      vi.mocked(getConversionsData).mockResolvedValue({ conversions: {}, storedRecords: {}, notes: [] } as any);
      const res: any = await convGET(mockReq("/api/marketing/conversions"));
      expect(res._status).toBe(200);
    });
  });

  describe("GET /api/marketing/integrations", () => {
    it("returns integrations data", async () => {
      vi.mocked(getIntegrationsData).mockResolvedValue({ generatedAt: new Date().toISOString(), integrations: [] });
      const res: any = await integrationsGET();
      expect(res._status).toBe(200);
    });
  });

  describe("GET /api/marketing/recommendations", () => {
    it("returns recommendations", async () => {
      vi.mocked(getRecommendations).mockResolvedValue({ generatedAt: new Date().toISOString(), items: [] });
      const res: any = await recGET(mockReq("/api/marketing/recommendations"));
      expect(res._status).toBe(200);
    });
  });

  describe("POST cache refresh endpoints", () => {
    it("clears overview cache", async () => {
      const res: any = await overviewPOST();
      expect(res._status).toBe(200);
      expect(clearOverviewCache).toHaveBeenCalled();
    });

    it("clears seo cache", async () => {
      const res: any = await seoPOST();
      expect(res._status).toBe(200);
    });

    it("clears content cache", async () => {
      const res: any = await contentPOST();
      expect(res._status).toBe(200);
    });

    it("clears ads cache", async () => {
      const res: any = await adsPOST();
      expect(res._status).toBe(200);
    });

    it("clears conversions cache", async () => {
      const res: any = await convPOST();
      expect(res._status).toBe(200);
    });

    it("clears recommendations cache", async () => {
      const res: any = await recPOST();
      expect(res._status).toBe(200);
    });

    it("POST /api/marketing/refresh clears all cache", async () => {
      const res: any = await refreshPOST();
      expect(res._status).toBe(200);
      expect(res._data).toHaveProperty("ok", true);
    });
  });

  describe("PATCH /api/marketing/recommendations", () => {
    beforeEach(() => { process.env.KV_REST_API_URL = "https://test"; });
    afterEach(() => { delete process.env.KV_REST_API_URL; });

    it("saves recommendation status", async () => {
      vi.mocked(saveRecommendationStatus).mockResolvedValue(undefined);
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/recommendations", { method: "PATCH", body: { id: "test-1", status: "done" } });
      const res: any = await recPATCH(req);
      expect(res._status).toBe(200);
      expect(saveRecommendationStatus).toHaveBeenCalledWith("test-1", "done");
    });

    it("rejects invalid status", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/recommendations", { method: "PATCH", body: { id: "test-1", status: "invalid" } });
      const res: any = await recPATCH(req);
      expect(res._status).toBe(400);
    });

    it("rejects missing id", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/recommendations", { method: "PATCH", body: { status: "done" } });
      const res: any = await recPATCH(req);
      expect(res._status).toBe(400);
    });

    it("rejects id over 200 chars", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/recommendations", { method: "PATCH", body: { id: "x".repeat(201), status: "done" } });
      const res: any = await recPATCH(req);
      expect(res._status).toBe(400);
    });

    it("returns 503 when Redis not configured", async () => {
      delete process.env.KV_REST_API_URL;
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/recommendations", { method: "PATCH", body: { id: "test-1", status: "done" } });
      const res: any = await recPATCH(req);
      expect(res._status).toBe(503);
    });
  });

  describe("POST /api/marketing/editorial", () => {
    beforeEach(() => { process.env.KV_REST_API_URL = "https://test"; });
    afterEach(() => { delete process.env.KV_REST_API_URL; });

    it("creates editorial item", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      vi.mocked(createEditorialItem).mockResolvedValue({ id: "ed-123", topic: "Test", plannedDate: "2026-12-20", status: "planned" });
      const req = mockReq("/api/marketing/editorial", { method: "POST", body: { topic: "Test topic", plannedDate: "2026-12-20" } });
      const res: any = await editorialPOST(req);
      expect(res._status).toBe(201);
      expect(res._data).toHaveProperty("id");
    });

    it("accepts optional draftId", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      vi.mocked(createEditorialItem).mockResolvedValue({ id: "ed-123", topic: "Test", plannedDate: "2026-12-20", status: "planned", draftId: "draft-abc" });
      const req = mockReq("/api/marketing/editorial", { method: "POST", body: { topic: "Test", plannedDate: "2026-12-20", draftId: "draft-abc" } });
      const res: any = await editorialPOST(req);
      expect(res._status).toBe(201);
    });

    it("rejects invalid date format", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/editorial", { method: "POST", body: { topic: "Test", plannedDate: "20-12-2026" } });
      const res: any = await editorialPOST(req);
      expect(res._status).toBe(400);
    });

    it("rejects missing topic", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/editorial", { method: "POST", body: { plannedDate: "2026-12-20" } });
      const res: any = await editorialPOST(req);
      expect(res._status).toBe(400);
    });

    it("returns 503 when Redis not configured", async () => {
      delete process.env.KV_REST_API_URL;
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/editorial", { method: "POST", body: { topic: "Test", plannedDate: "2026-12-20" } });
      const res: any = await editorialPOST(req);
      expect(res._status).toBe(503);
    });
  });

  describe("PATCH /api/marketing/editorial", () => {
    beforeEach(() => { process.env.KV_REST_API_URL = "https://test"; });
    afterEach(() => { delete process.env.KV_REST_API_URL; });

    it("updates editorial status", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      vi.mocked(updateEditorialStatus).mockResolvedValue({ id: "ed-123", topic: "Test", plannedDate: "2026-12-20", status: "review" });
      const req = mockReq("/api/marketing/editorial", { method: "PATCH", body: { id: "ed-123", status: "review" } });
      const res: any = await editorialPATCH(req);
      expect(res._status).toBe(200);
    });

    it("rejects invalid status", async () => {
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/editorial", { method: "PATCH", body: { id: "ed-123", status: "invalid" } });
      const res: any = await editorialPATCH(req);
      expect(res._status).toBe(400);
    });

    it("returns 503 when Redis not configured", async () => {
      delete process.env.KV_REST_API_URL;
      vi.mocked(previewGuard).mockReturnValue(null);
      const req = mockReq("/api/marketing/editorial", { method: "PATCH", body: { id: "ed-123", status: "review" } });
      const res: any = await editorialPATCH(req);
      expect(res._status).toBe(503);
    });
  });

  describe("GET /api/marketing/export", () => {
    it("returns CSV for valid sections", async () => {
      vi.mocked(exportCsv).mockResolvedValue({ csv: "col1,col2\nval1,val2\n", filename: "test.csv" });
      for (const section of ["overview", "seo", "content", "ads", "conversions", "queries", "pages"]) {
        const res: any = await exportGET(mockReq(`/api/marketing/export?section=${section}&period=7d`));
        expect(res._status).toBe(200);
      }
    });

    it("rejects missing section", async () => {
      const res: any = await exportGET(mockReq("/api/marketing/export"));
      expect(res._status).toBe(400);
    });

    it("rejects invalid section", async () => {
      const res: any = await exportGET(mockReq("/api/marketing/export?section=invalid"));
      expect(res._status).toBe(400);
    });

    it("rejects invalid period", async () => {
      const res: any = await exportGET(mockReq("/api/marketing/export?section=overview&period=invalid"));
      expect(res._status).toBe(400);
    });
  });
});
