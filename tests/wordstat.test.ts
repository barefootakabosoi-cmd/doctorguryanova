import { describe, it, expect, vi } from "vitest";
import { buildRequest, parseResponse, cacheKey, fetchWordstat, prepareKeywords, validateRegionIds } from "../src/lib/wordstat";

describe("wordstat helper", () => {
  it("buildRequest produces correct shape", () => {
    const req = buildRequest(["migraine"], [0]);
    expect(req).toHaveProperty("method", "hasSearchVolume");
    expect(req).toHaveProperty("params.SelectionCriteria.Keywords", ["migraine"]);
    expect(req).toHaveProperty("params.SelectionCriteria.RegionIds", [0]);
    expect(req).toHaveProperty("params.FieldNames");
  });

  it("parseResponse extracts items with YES/NO", () => {
    const raw = {
      result: {
        HasSearchVolumeResults: [
          { Keyword: "migraine", RegionIds: [0], AllDevices: "YES", MobilePhones: "NO", Tablets: "YES", Desktops: "NO" },
        ],
      },
    };
    const items = parseResponse(raw);
    expect(items).toHaveLength(1);
    expect(items[0].Keyword).toBe("migraine");
    expect(items[0].AllDevices).toBe("YES");
    expect(items[0].MobilePhones).toBe("NO");
  });

  it("parseResponse throws on non-YES/NO device value", () => {
    const raw = {
      result: {
        HasSearchVolumeResults: [
          { Keyword: "k", RegionIds: [0], AllDevices: "MAYBE", MobilePhones: "NO", Tablets: "NO", Desktops: "NO" },
        ],
      },
    };
    expect(() => parseResponse(raw)).toThrow("expected YES or NO");
  });

  it("parseResponse throws on missing Keyword", () => {
    const raw = {
      result: {
        HasSearchVolumeResults: [
          { RegionIds: [0], AllDevices: "YES", MobilePhones: "NO", Tablets: "NO", Desktops: "NO" },
        ],
      },
    };
    expect(() => parseResponse(raw)).toThrow("Missing Keyword");
  });

  it("parseResponse throws on Yandex error", () => {
    const raw = { error: { error_string: "Access denied" } };
    expect(() => parseResponse(raw)).toThrow("Access denied");
  });

  it("parseResponse throws on unexpected shape", () => {
    expect(() => parseResponse({ result: {} })).toThrow("Unexpected Yandex API response shape");
  });

  it("cacheKey uses SHA-256 from sorted inputs", () => {
    const a = cacheKey(["b", "a"], [2, 1]);
    const b = cacheKey(["a", "b"], [1, 2]);
    expect(a).toBe(b);
    expect(a).toMatch(/^ws:[a-f0-9]{64}$/);
  });

  it("prepareKeywords trims and deduplicates", () => {
    expect(prepareKeywords([" a ", " b ", " a "])).toEqual(["a", "b"]);
  });

  it("prepareKeywords drops empty after trim", () => {
    expect(prepareKeywords(["", "  ", "a"])).toEqual(["a"]);
  });

  it("fetchWordstat calls API and parses response", async () => {
    const mockJson = {
      result: {
        HasSearchVolumeResults: [
          { Keyword: "test", RegionIds: [0], AllDevices: "YES", MobilePhones: "NO", Tablets: "NO", Desktops: "YES" },
        ],
      },
    };
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => mockJson,
    })));
    const items = await fetchWordstat("fake-token", ["test"], [0]);
    expect(items).toHaveLength(1);
    expect(items[0].AllDevices).toBe("YES");
    vi.unstubAllGlobals();
  });

  it("fetchWordstat throws on HTTP error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403 })));
    await expect(fetchWordstat("t", ["x"], [0])).rejects.toThrow("Yandex API HTTP 403");
    vi.unstubAllGlobals();
  });

  describe("validateRegionIds", () => {
    it("accepts [0]", () => { expect(validateRegionIds([0])).toBeNull(); });
    it("accepts positive ids", () => { expect(validateRegionIds([1, 2])).toBeNull(); });
    it("accepts mix of positive and negative", () => { expect(validateRegionIds([1, -219])).toBeNull(); });
    it("rejects empty", () => { expect(validateRegionIds([])).toMatch(/empty/); });
    it("rejects all negative", () => { expect(validateRegionIds([-1, -2])).toMatch(/all negative/); });
    it("rejects 0 combined with negative", () => { expect(validateRegionIds([0, -1])).toMatch(/cannot combine/); });
  });
});
