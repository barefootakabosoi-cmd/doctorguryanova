import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseCampaignTSV, getDirectConfig, directSourceState } from "../src/lib/direct";

// Ensure env is set for all tests that need it
beforeEach(() => {
  process.env.YANDEX_DIRECT_TOKEN = "test-token";
  process.env.YANDEX_DIRECT_LOGIN = "test-login";
});

describe("Direct TSV parsing (real export)", () => {
  it("parses valid TSV with multiple campaigns", () => {
    const tsv = [
      'CampaignId\tCampaignName\tCost\tImpressions\tClicks',
      '123\tCampaign A\t100.50\t5000\t100',
      '456\tCampaign B\t50.25\t2000\t25',
      '789\tCampaign C\t0\t0\t0',
      'Итого\t\t150.75\t7000\t125',
    ].join("\n");
    const result = parseCampaignTSV(tsv);
    expect(result.campaigns).toHaveLength(3);
    expect(result.campaigns[0].id).toBe("123");
    expect(result.campaigns[0].name).toBe("Campaign A");
    expect(result.campaigns[0].cost).toBe(100.5);
    expect(result.campaigns[0].impressions).toBe(5000);
    expect(result.campaigns[0].clicks).toBe(100);
    expect(result.campaigns[0].ctr).toBe(2);
    expect(result.campaigns[0].cpc).toBe(1.01);
    expect(result.campaigns[1].name).toBe("Campaign B");
    expect(result.campaigns[2].ctr).toBeNull();
    expect(result.campaigns[2].cpc).toBeNull();
    expect(result.totals).not.toBeNull();
    expect(result.totals!.impressions).toBe(7000);
    expect(result.totals!.clicks).toBe(125);
    expect(result.totals!.cost).toBe(150.75);
    expect(result.totals!.ctr).toBe(1.79);
    expect(result.totals!.cpc).toBe(1.21);
  });


  it("skips metadata lines starting with #", () => {
    const tsv = [
      '#Report generated at 2024-01-01',
      '#Params: test',
      'CampaignId\tCampaignName\tCost\tImpressions\tClicks',
      '123\tTest\t10\t100\t5',
    ].join("\n");
    const result = parseCampaignTSV(tsv);
    expect(result.campaigns).toHaveLength(1);
  });

  it("handles empty TSV", () => {
    expect(parseCampaignTSV("").campaigns).toHaveLength(0);
  });

  it("handles TSV with only header", () => {
    expect(parseCampaignTSV("CampaignId\tCost\tImpressions\tClicks\n").campaigns).toHaveLength(0);
  });

  it("throws on missing required columns", () => {
    expect(() => parseCampaignTSV("Name\tValue\nA\t1\n")).toThrow("missing required column");
  });

  it("handles Windows CRLF line endings", () => {
    const tsv = "CampaignId\tCampaignName\tCost\tImpressions\tClicks\r\n123\tTest\t10\t100\t5\r\n";
    const result = parseCampaignTSV(tsv);
    expect(result.campaigns).toHaveLength(1);
  });

  it("parses monetary values with space thousand separators", () => {
    const tsv = [
      'CampaignId\tCampaignName\tCost\tImpressions\tClicks',
      '123\tTest\t1 234.56\t5000\t100',
    ].join("\n");
    const result = parseCampaignTSV(tsv);
    expect(result.campaigns[0].cost).toBe(1234.56);
  });

  it("parses monetary values with comma as decimal", () => {
    const tsv = [
      'CampaignId\tCampaignName\tCost\tImpressions\tClicks',
      '123\tTest\t1234,56\t5000\t100',
    ].join("\n");
    const result = parseCampaignTSV(tsv);
    expect(result.campaigns[0].cost).toBe(1234.56);
  });

  it("handles zero-cost campaign", () => {
    const tsv = [
      'CampaignId\tCampaignName\tCost\tImpressions\tClicks',
      '123\tFree\t0\t1000\t0',
    ].join("\n");
    const result = parseCampaignTSV(tsv);
    expect(result.campaigns[0].cost).toBe(0);
    expect(result.campaigns[0].ctr).toBe(0);
    expect(result.campaigns[0].cpc).toBeNull();
  });

  it("handles dash as no-data marker", () => {
    const tsv = [
      'CampaignId\tCampaignName\tCost\tImpressions\tClicks',
      '123\tTest\t-\t-\t-',
    ].join("\n");
    const result = parseCampaignTSV(tsv);
    expect(result.campaigns[0].cost).toBeNull();
    expect(result.campaigns[0].impressions).toBeNull();
    expect(result.campaigns[0].clicks).toBeNull();
  });

  it("handles em-dash as no-data marker", () => {
    const tsv = [
      'CampaignId\tCampaignName\tCost\tImpressions\tClicks',
      '123\tTest\t—\t—\t—',
    ].join("\n");
    const result = parseCampaignTSV(tsv);
    expect(result.campaigns[0].cost).toBeNull();
    expect(result.campaigns[0].impressions).toBeNull();
    expect(result.campaigns[0].clicks).toBeNull();
  });
});

describe("Direct config and source state", () => {
  it("returns not-configured when YANDEX_DIRECT_TOKEN is missing", () => {
    delete process.env.YANDEX_DIRECT_TOKEN;
    expect(getDirectConfig()).toBeNull();
    const state = directSourceState();
    expect(state.status).toBe("not-configured");
    process.env.YANDEX_DIRECT_TOKEN = "test-token";
  });

  it("returns partial when token is set", () => {
    expect(getDirectConfig()).not.toBeNull();
    expect(getDirectConfig()!.token).toBe("test-token");
    const state = directSourceState();
    expect(state.status).toBe("partial");
  });
});
describe("Direct async repeated POST logic", () => {
  const VALID_TSV = "CampaignId\tCampaignName\tCost\tImpressions\tClicks\n123\tTest\t10\t100\t5\n";

  it("returns 200 immediately on first POST", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      status: 200,
      headers: new Map(),
      text: () => Promise.resolve(VALID_TSV),
    });
    vi.stubGlobal("fetch", mockFetch);

    const { getCampaignsReport } = await import("../src/lib/direct");
    const result = await getCampaignsReport("2024-01-01", "2024-01-31");
    expect(result.error).toBeUndefined();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.direct.yandex.com/report/v1",
      expect.objectContaining({ method: "POST" }),
    );

    vi.unstubAllGlobals();
  });

  it("re-POSTs on 202 and succeeds on second attempt", async () => {
    let callCount = 0;
    const mockFetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.resolve({
          status: 202,
          headers: new Map(Object.entries({ "retryIn": "1" })),
          text: () => Promise.resolve(""),
        });
      }
      return Promise.resolve({
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(VALID_TSV),
      });
    });
    vi.stubGlobal("fetch", mockFetch);

    const { getCampaignsReport } = await import("../src/lib/direct");
    const result = await getCampaignsReport("2024-01-01", "2024-01-31");
    expect(result.error).toBeUndefined();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0][0]).toBe("https://api.direct.yandex.com/report/v1");
    expect(mockFetch.mock.calls[0][1].method).toBe("POST");
    expect(mockFetch.mock.calls[1][0]).toBe("https://api.direct.yandex.com/report/v1");
    expect(mockFetch.mock.calls[1][1].method).toBe("POST");

    vi.unstubAllGlobals();
  });

  it("re-POSTs on 201 (same as 202, no GET polling)", async () => {
    let callCount = 0;
    const mockFetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.resolve({
          status: 201,
          headers: new Map(Object.entries({ "retryIn": "1" })),
          text: () => Promise.resolve(""),
        });
      }
      return Promise.resolve({
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(VALID_TSV),
      });
    });
    vi.stubGlobal("fetch", mockFetch);

    const { getCampaignsReport } = await import("../src/lib/direct");
    const result = await getCampaignsReport("2024-01-01", "2024-01-31");
    expect(result.error).toBeUndefined();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    for (const call of mockFetch.mock.calls) {
      expect(call[1].method).toBe("POST");
    }

    vi.unstubAllGlobals();
  });

  it("gives up after max retries and returns error", { timeout: 15000 }, async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      status: 202,
      headers: new Map(Object.entries({ "retryIn": "1" })),
      text: () => Promise.resolve(""),
    });
    vi.stubGlobal("fetch", mockFetch);

    const { getCampaignsReport } = await import("../src/lib/direct");
    const result = await getCampaignsReport("2024-01-01", "2024-01-31");
    expect(result.error).toContain("превышено число попыток");
    expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(5);

    vi.unstubAllGlobals();
  });

  it("respects AbortSignal and returns timeout error", async () => {
    const controller = new AbortController();
    const mockFetch = vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    });
    vi.stubGlobal("fetch", mockFetch);

    const { getCampaignsReport } = await import("../src/lib/direct");
    const result = await getCampaignsReport("2024-01-01", "2024-01-31", controller.signal);
    expect(result.error).toBeTruthy();

    vi.unstubAllGlobals();
  });

  it("returns error on non-200/201/202 status", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      status: 400,
      headers: new Map(),
      text: () => Promise.resolve("Bad Request"),
    });
    vi.stubGlobal("fetch", mockFetch);

    const { getCampaignsReport } = await import("../src/lib/direct");
    const result = await getCampaignsReport("2024-01-01", "2024-01-31");
    expect(result.error).toContain("400");

    vi.unstubAllGlobals();
  });

  it("returns error on network failure", async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error("ENOTFOUND"));
    vi.stubGlobal("fetch", mockFetch);

    const { getCampaignsReport } = await import("../src/lib/direct");
    const result = await getCampaignsReport("2024-01-01", "2024-01-31");
    expect(result.error).toContain("network-error");

    vi.unstubAllGlobals();
  });
});
