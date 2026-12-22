import { describe, it, expect, vi, beforeEach } from "vitest";

// Mocks must be at top level before any imports
vi.mock("@/lib/blog-data", () => ({
  getAllPosts: vi.fn(),
}));

vi.mock("@/lib/marketing/metrika", () => {
  const getTopPages = vi.fn();
  return {
    getTopPages,
    getTopPagesWithSourceState: vi.fn(async (...args: unknown[]) => ({
      pages: await getTopPages(...args),
      sourceState: {
        id: "metrika-top-pages",
        label: "Яндекс.Метрика — статистика страниц",
        status: "ok",
      },
    })),
  };
});

vi.mock("@/lib/marketing/cache", () => ({
  memo: (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
  invalidateCache: vi.fn(),
}));

vi.mock("@/lib/site", () => ({
  SITE_URL: "https://doctorguryanova.ru",
}));

import { getContentData, getEditorialPlan } from "../src/lib/marketing/content";
import { getAllPosts } from "@/lib/blog-data";
import { getTopPages } from "@/lib/marketing/metrika";
import type { BlogPost } from "@/lib/blog-data";

function withEnv(vars: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    process.env[k] = v;
  }
  return fn().finally(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

describe("getContentData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns empty opportunities when no credentials are set", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([]);

      const data = await getContentData("30d");

      expect(data.opportunities).toEqual([]);
      expect(data.articles).toEqual([]);
      expect(data.editorialPlan).toEqual([]);
    });
  });

  it("returns empty opportunities when page data has no previousVisits", async () => {
    await withEnv({}, async () => {
      const mockPost: BlogPost = {
        slug: "test-article",
        title: "Test Article",
        excerpt: "",
        content: "",
        keywords: ["test"],
        type: "seo",
        publishedAt: "2025-01-01",
        updatedAt: "2025-01-01",
        readTime: 5,
      };

      vi.mocked(getAllPosts).mockResolvedValue([mockPost]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/blog/test-article", visits: 5, previousVisits: null, searchVisits: null },
      ]);

      const data = await getContentData("30d");

      // previousVisits is null → no opportunity
      expect(data.opportunities).toEqual([]);
      expect(data.articles).toHaveLength(1);
      expect(data.articles[0].visits).toBe(5);
    });
  });

  it("does not fabricate internal-links-1 or any other unsupported opportunity", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([]);

      const data = await getContentData("30d");

      const ids = data.opportunities.map((o) => o.id);
      expect(ids).not.toContain("internal-links-1");
      expect(data.opportunities).toHaveLength(0);
    });
  });

  it("does not fabricate demand, frequency, conversions or relatedServices", async () => {
    await withEnv({}, async () => {
      const mockPost: BlogPost = {
        slug: "test-article",
        title: "Test Article",
        excerpt: "",
        content: "",
        keywords: ["test"],
        type: "seo",
        publishedAt: "2025-01-01",
        updatedAt: "2025-01-01",
        readTime: 5,
      };

      vi.mocked(getAllPosts).mockResolvedValue([mockPost]);
      vi.mocked(getTopPages).mockResolvedValue([]);

      const data = await getContentData("30d");

      expect(data.articles).toHaveLength(1);
      expect(data.articles[0].searchVisits).toBeNull();
      expect(data.articles[0].conversions).toBeNull();
      expect(data.articles[0].relatedServices).toEqual([]);
    });
  });

  // --- Traffic decline opportunity tests ---

  it("creates opportunity when page has real traffic decline (visits < previousVisits)", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/blog/article-1", visits: 10, previousVisits: 50, searchVisits: null },
      ]);

      const data = await getContentData("30d");

      expect(data.opportunities).toHaveLength(1);
      expect(data.opportunities[0].topic).toBe("Проверить снижение трафика");
      expect(data.opportunities[0].reason).toContain("10");
      expect(data.opportunities[0].reason).toContain("50");
      expect(data.opportunities[0].reason).toContain("30 дней");
      expect(data.opportunities[0].visits).toBe(10);
      expect(data.opportunities[0].href).toBe("https://doctorguryanova.ru/blog/article-1");
    });
  });

  it("does not create opportunity when previousVisits is null", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/blog/article-1", visits: 10, previousVisits: null, searchVisits: null },
      ]);

      const data = await getContentData("30d");

      expect(data.opportunities).toEqual([]);
    });
  });

  it("does not create opportunity when visits >= previousVisits (growth)", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/blog/article-1", visits: 80, previousVisits: 50, searchVisits: null },
      ]);

      const data = await getContentData("30d");

      expect(data.opportunities).toEqual([]);
    });
  });

  it("does not create opportunity when visits equals previousVisits (no change)", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/blog/article-1", visits: 50, previousVisits: 50, searchVisits: null },
      ]);

      const data = await getContentData("30d");

      expect(data.opportunities).toEqual([]);
    });
  });

  it("does not create opportunity when previousVisits is 0", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/blog/article-1", visits: 0, previousVisits: 0, searchVisits: null },
      ]);

      const data = await getContentData("30d");

      expect(data.opportunities).toEqual([]);
    });
  });

  it("limits opportunities to top 20 by absolute decline", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);

      // Create 25 pages with varying declines
      const stats = Array.from({ length: 25 }, (_, i) => ({
        url: `https://doctorguryanova.ru/page-${i + 1}`,
        visits: 10,
        previousVisits: 50 + i * 10, // decline grows: 40, 50, 60, ...
        searchVisits: null as null,
      }));

      vi.mocked(getTopPages).mockResolvedValue(stats);

      const data = await getContentData("30d");

      expect(data.opportunities).toHaveLength(20);

      // Should be sorted by decline descending — the biggest declines first
      // page-24 has previousVisits=50+240=290, decline=280
      // page-0 has previousVisits=50, decline=40
      expect(data.opportunities[0].href).toBe("https://doctorguryanova.ru/page-25");
      expect(data.opportunities[19].href).toBe("https://doctorguryanova.ru/page-6");
    });
  });

  it("skips pages where previousVisits is null even among declining pages", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/page-a", visits: 5, previousVisits: 100, searchVisits: null },
        { url: "https://doctorguryanova.ru/page-b", visits: 5, previousVisits: null, searchVisits: null },
        { url: "https://doctorguryanova.ru/page-c", visits: 5, previousVisits: 100, searchVisits: null },
      ]);

      const data = await getContentData("30d");

      expect(data.opportunities).toHaveLength(2);
      expect(data.opportunities.every((o) => o.topic === "Проверить снижение трафика")).toBe(true);
    });
  });

  it("includes period label in reason text", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/page", visits: 10, previousVisits: 50, searchVisits: null },
      ]);

      const data7d = await getContentData("7d");
      const data90d = await getContentData("90d");

      expect(data7d.opportunities[0].reason).toContain("7 дней");
      expect(data90d.opportunities[0].reason).toContain("90 дней");
    });
  });

  it("decline percentage is calculated correctly in reason", async () => {
    await withEnv({}, async () => {
      vi.mocked(getAllPosts).mockResolvedValue([]);
      vi.mocked(getTopPages).mockResolvedValue([
        { url: "https://doctorguryanova.ru/page", visits: 30, previousVisits: 120, searchVisits: null },
      ]);

      const data = await getContentData("30d");

      // decline = 90, pct = (90/120)*100 = 75
      expect(data.opportunities[0].reason).toContain("−75%");
    });
  });
});

describe("getEditorialPlan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns empty array when KV_REST_API_URL is missing", async () => {
    await withEnv({}, async () => {
      const plan = await getEditorialPlan();
      expect(plan).toEqual([]);
    });
  });

  it("returns empty array when KV_REST_API_TOKEN is missing", async () => {
    await withEnv({ KV_REST_API_URL: "https://test.upstash.io" }, async () => {
      const plan = await getEditorialPlan();
      expect(plan).toEqual([]);
    });
  });

  it("returns empty array when both credentials are missing", async () => {
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    const plan = await getEditorialPlan();
    expect(plan).toEqual([]);
  });
});
