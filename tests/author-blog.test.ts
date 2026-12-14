import { describe, it, expect } from "vitest";
import {
  safeJsonLd,
  sanitizePost,
  validateDraftId,
  assertDraftId,
  parseRedisValue,
  sanitizeTelegramPost,
  formatChannelPost,
  sanitizeImageUrl,
  normalizeArticleContent,
  publishPost,
  publishPostSchema,
  publishBodySchema,
} from "../src/lib/content-publishing";

function fakeRedis(store: Record<string, unknown> = {}) {
  return {
    get: async (key: string) => store[key] ?? null,
    set: async (key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) => {
      if (opts?.nx) {
        if (store[key] !== undefined) return null;
        store[key] = value;
        return "OK";
      }
      store[key] = value;
    },
    del: async (key: string) => { delete store[key]; },
  };
}

// ─── Sanitization & cyrillic support ────────────────────────────────

describe("author-blog: sanitizePost cyrillic", () => {
  it("keeps cyrillic text in title and excerpt", () => {
    const result = sanitizePost({
      title: "Остеопатия при болях в спине",
      content: "<p>Полезная информация о лечении</p>",
      excerpt: "Врач-невролог с 49-летним стажем рассказывает",
    });
    expect(result.title).toBe("Остеопатия при болях в спине");
    expect(result.excerpt).toBe("Врач-невролог с 49-летним стажем рассказывает");
    expect(result.content).toContain("Полезная информация о лечении");
  });

  it("generates latin slug from cyrillic title", () => {
    const result = sanitizePost({
      title: "Гирудотерапия — лечение пиявками",
      content: "<p>Текст</p>",
    });
    expect(result.slug).toBe("girudoterapiya-lechenie-piyavkami");
  });

  it("accepts explicit slug", () => {
    const result = sanitizePost({
      title: "Любой заголовок",
      content: "<p>Текст</p>",
      slug: "my-custom-slug",
    });
    expect(result.slug).toBe("my-custom-slug");
  });

  it("preserves allowed HTML formatting in content", () => {
    const result = sanitizePost({
      title: "Test",
      content: "<p><b>Жирный</b> и <i>курсив</i> текст</p><ul><li>Пункт</li></ul>",
    });
    expect(result.content).toContain("<b>Жирный</b>");
    expect(result.content).toContain("<i>курсив</i>");
    expect(result.content).toContain("<ul>");
  });

  it("strips script tags from content", () => {
    const result = sanitizePost({
      title: "Safe",
      content: "<p>Text</p><script>alert(1)</script>",
    });
    expect(result.content).not.toContain("<script>");
    expect(result.content).toBe("<p>Text</p>");
  });

  it("computes readTime from content length", () => {
    const long = "<p>" + Array(600).fill("word").join(" ") + "</p>";
    const result = sanitizePost({ title: "T", content: long });
    expect(result.readTime).toBeGreaterThanOrEqual(3);
  });

  it("preserves the original publication date when republishing", () => {
    const result = sanitizePost({
      title: "Обновлённая статья",
      content: "<p>Новый текст</p>",
      publishedAt: "2026-11-05",
    });
    expect(result.publishedAt).toBe("2026-11-05");
  });

  it("keeps a safe cover image and rejects unsafe URLs", () => {
    const result = sanitizePost({
      title: "Статья с изображением",
      content: "<p>Текст</p>",
      image: "https://cdn.example.com/article.jpg",
    });
    expect(result.image).toBe("https://cdn.example.com/article.jpg");
    expect(sanitizeImageUrl("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeImageUrl("//evil.example/image.jpg")).toBeUndefined();
  });

  it("does not allow a second H1 inside article content", () => {
    const result = sanitizePost({ title: "Заголовок", content: "<h1>Дубль</h1><h2>Раздел</h2>" });
    expect(result.content).not.toContain("<h1>");
    expect(result.content).toContain("<h2>Раздел</h2>");
  });

  it("turns plain-text paragraphs into safe article HTML", () => {
    const result = sanitizePost({
      title: "Обычный текст",
      content: "Первый абзац\nс продолжением.\n\nВторой <абзац>.",
    });
    expect(result.content).toBe("<p>Первый абзац<br />с продолжением.</p><p>Второй &lt;абзац&gt;.</p>");
    expect(normalizeArticleContent("<h2>Раздел</h2><p>Текст</p>")).toBe("<h2>Раздел</h2><p>Текст</p>");
  });
});

// ─── KV publishing ──────────────────────────────────────────────────

describe("author-blog: publishPost", () => {
  it("saves post to KV and updates index", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Новая статья", content: "<p>Текст</p>" });
    const result = await publishPost(redis, post);
    expect(result.slug).toBe("novaya-statya");
    expect(store["post:novaya-statya"]).toBeTruthy();
    expect(store["posts:index"]).toContain("novaya-statya");
  });

  it("deletes draft after publish when draftId provided", async () => {
    const store: Record<string, unknown> = {
      "draft-123": JSON.stringify({ post: { title: "T", content: "C" } }),
    };
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Published", content: "<p>Content</p>" });
    await publishPost(redis, post, "draft-123");
    expect(store["draft-123"]).toBeUndefined();
  });

  it("is idempotent — same slug not duplicated in index", async () => {
    const store: Record<string, unknown> = {
      "posts:index": JSON.stringify(["existing"]),
    };
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Existing", content: "<p>X</p>", slug: "existing" });
    await publishPost(redis, post);
    const index = JSON.parse(store["posts:index"] as string);
    expect(index).toEqual(["existing"]);
  });

  it("handles concurrent publishes", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const a = sanitizePost({ title: "Alpha", content: "<p>A</p>" });
    const b = sanitizePost({ title: "Beta", content: "<p>B</p>" });
    await Promise.all([publishPost(redis, a), publishPost(redis, b)]);
    const index = JSON.parse(store["posts:index"] as string);
    expect(index).toEqual(expect.arrayContaining(["alpha", "beta"]));
  });
});

// ─── Telegram co-publishing (format, no real send) ──────────────────

describe("author-blog: Telegram co-publishing", () => {
  it("formatChannelPost includes site link and doctor name", () => {
    const result = formatChannelPost("Новая статья о неврологии", "new-article");
    expect(result).toContain("Новая статья о неврологии");
    expect(result).toContain("doctorguryanova.ru/blog/new-article");
    expect(result).toContain("Гурьянова В.А.");
  });

  it("sanitizes Telegram post HTML", () => {
    const dirty = "Normal text <script>alert(1)</script>";
    const result = formatChannelPost(dirty, "slug");
    expect(result).not.toContain("<script>");
    expect(result).toContain("Normal text");
  });

  it("publishPost does not send Telegram — only the route handler does", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Только сайт", content: "<p>Текст</p>" });
    await publishPost(redis, post);
    expect(store["post:tolko-sayt"]).toBeTruthy();
  });
});
