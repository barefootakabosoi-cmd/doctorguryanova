import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { isAdminAuthorized, previewGuard, buildMarketingContext } = vi.hoisted(() => ({
  isAdminAuthorized: vi.fn(),
  previewGuard: vi.fn(),
  buildMarketingContext: vi.fn(),
}));

vi.mock("@/lib/admin-auth", () => ({ isAdminAuthorized }));
vi.mock("@/lib/preview-guard", () => ({ previewGuard }));
vi.mock("@/lib/ai-providers/context", () => ({ buildMarketingContext }));

import { GET } from "./route";

const request = () => new NextRequest("https://preview.example.com/api/admin/ai/source-health");

describe("AI source health endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    previewGuard.mockReturnValue(null);
    isAdminAuthorized.mockReturnValue(true);
    buildMarketingContext.mockResolvedValue({
      generatedAt: "2026-12-22T12:00:00.000Z",
      sourceQuality: {
        metrika: {
          configured: true,
          requestSucceeded: true,
          dataReceived: false,
          fresh: null,
          complete: null,
          status: "empty",
          details: ["Пустой ответ не доказывает отсутствие спроса."],
        },
      },
      overview: "must not be exposed",
    });
  });

  it("fails closed when preview guard blocks the request", async () => {
    previewGuard.mockReturnValue(new Response("Preview deployment", { status: 503 }));
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(isAdminAuthorized).not.toHaveBeenCalled();
    expect(buildMarketingContext).not.toHaveBeenCalled();
  });

  it("requires admin authentication", async () => {
    isAdminAuthorized.mockReturnValue(false);
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(buildMarketingContext).not.toHaveBeenCalled();
  });

  it("returns only source-quality metadata and disables caching", async () => {
    const response = await GET(request());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.sources).toEqual([{
      id: "metrika",
      label: "Яндекс.Метрика — посещаемость",
      configured: true,
      requestSucceeded: true,
      dataReceived: false,
      fresh: null,
      complete: null,
      status: "empty",
      details: ["Пустой ответ не доказывает отсутствие спроса."],
    }]);
    expect(body.overview).toBeUndefined();
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("returns a generic error when source diagnostics fail", async () => {
    buildMarketingContext.mockRejectedValue(new Error("private provider details"));
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private provider details");
  });
});
