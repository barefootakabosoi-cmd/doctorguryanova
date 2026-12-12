import { describe, it, expect } from "vitest";
import {
  safeJsonLd,
  sanitizePost,
  validateDraftId,
  assertDraftId,
  parseRedisValue,
  sanitizeTelegramPost,
  formatChannelPost,
  publishPost,
  publishPostSchema,
  publishBodySchema,
} from "../src/lib/content-publishing";

describe("safeJsonLd", () => {
  it("escapes every < as \\u003c", () => {
    const malicious = { html: '</script><script>alert(1)</script>' };
    const result = safeJsonLd(malicious);
    expect(result).not.toContain("</script>");
    expect(result).not.toContain("<");
    expect(result).toContain("\\u003c");
    expect(JSON.parse(result).html).toBe('</script><script>alert(1)</script>');
  });

  it("escapes case-insensitive </Script>", () => {
    const result = safeJsonLd({ x: '</Script>' });
    expect(result).not.toContain("</Script>");
    expect(result).not.toContain("<");
  });

  it("escapes U+2028 and U+2029", () => {
    const result = safeJsonLd({ a: "hello\u2028world\u2029" });
    expect(result).toContain("\\u2028");
    expect(result).toContain("\\u2029");
    expect(JSON.parse(result).a).toBe("hello\u2028world\u2029");
  });

  it("produces valid JSON that round-trips", () => {
    const obj = { a: 1, b: "hello", c: null };
    const result = safeJsonLd(obj);
    expect(JSON.parse(result)).toEqual(obj);
  });
});

describe("sanitizePost", () => {
  it("rejects values that become empty after sanitization", () => {
    expect(() => sanitizePost({ title: "<script></script>", content: "<p>Text</p>" })).toThrow();
    expect(() => sanitizePost({ title: "Title", content: "<script></script>" })).toThrow();
    expect(() => sanitizePost({ title: "😀", content: "<p>Text</p>" })).toThrow();
  });

  it("strips HTML tags from title and excerpt, keeping text", () => {
    const result = sanitizePost({
      title: '<b>Hello</b> & <i>world</i>',
      content: "<p>Hello</p>",
      excerpt: '<script>alert(1)</script>Desc',
    });
    expect(result.title).toBe('Hello &amp; world');
    expect(result.excerpt).toBe("Desc");
  });

  it("sanitizes HTML in content", () => {
    const result = sanitizePost({
      title: "Safe",
      content: '<script>alert(1)</script><p>Hello <b>world</b></p>',
    });
    expect(result.content).not.toContain("<script>");
    expect(result.content).toContain("<p>Hello <b>world</b></p>");
  });

  it("strips HTML from keywords", () => {
    const result = sanitizePost({
      title: "Test",
      content: "x",
      keywords: ["<b>bold</b>", "normal"],
    });
    expect(result.keywords).toEqual(["bold", "normal"]);
  });

  it("generates slug from title when slug is empty", () => {
    const result = sanitizePost({
      title: "Привет мир",
      content: "x",
    });
    expect(result.slug).toBe("privet-mir");
  });

  it("uses explicit slug when provided", () => {
    const result = sanitizePost({
      title: "Привет мир",
      content: "x",
      slug: "hello-world",
    });
    expect(result.slug).toBe("hello-world");
  });

  it("sets default type and computes readTime", () => {
    const longContent = "<p>" + "word ".repeat(600) + "</p>";
    const result = sanitizePost({ title: "T", content: longContent });
    expect(result.type).toBe("research");
    expect(result.readTime).toBeGreaterThanOrEqual(3);
  });

  it("accepts valid type enum values", () => {
    const seo = sanitizePost({ title: "T", content: "x", type: "seo" });
    expect(seo.type).toBe("seo");
    const faq = sanitizePost({ title: "T", content: "x", type: "faq" });
    expect(faq.type).toBe("faq");
  });

  it("defaults to research for unknown type", () => {
    const result = sanitizePost({ title: "T", content: "x", type: "invalid" });
    expect(result.type).toBe("research");
  });

  it("trims title and excerpt", () => {
    const result = sanitizePost({ title: "  Hello  ", content: "x", excerpt: "  Desc  " });
    expect(result.title).toBe("Hello");
    expect(result.excerpt).toBe("Desc");
  });
});

describe("validateDraftId", () => {
  it("accepts valid draft- prefix", () => {
    expect(validateDraftId("draft-12345")).toBe(true);
    expect(validateDraftId("draft-" + "a".repeat(10))).toBe(true);
  });

  it("rejects bare 'draft-'", () => {
    expect(validateDraftId("draft-")).toBe(false);
  });

  it("rejects non-string values", () => {
    expect(validateDraftId(123)).toBe(false);
    expect(validateDraftId(null)).toBe(false);
    expect(validateDraftId(undefined)).toBe(false);
  });

  it("rejects ids without prefix", () => {
    expect(validateDraftId("post:abc")).toBe(false);
    expect(validateDraftId("abc")).toBe(false);
  });
});

describe("assertDraftId", () => {
  it("returns the id on valid input", () => {
    expect(assertDraftId("draft-abc")).toBe("draft-abc");
  });

  it("throws on invalid input", () => {
    expect(() => assertDraftId("bad")).toThrow("draft-");
    expect(() => assertDraftId(null)).toThrow("draft-");
  });
});

describe("parseRedisValue", () => {
  it("returns null for null/undefined", () => {
    expect(parseRedisValue(null)).toBeNull();
    expect(parseRedisValue(undefined)).toBeNull();
  });

  it("parses JSON string", () => {
    const result = parseRedisValue('{"a":1}');
    expect(result).toEqual({ a: 1 });
  });

  it("returns plain string if not valid JSON", () => {
    const result = parseRedisValue("hello");
    expect(result).toBe("hello");
  });

  it("passes through objects as-is (Upstash auto-deserialized)", () => {
    const obj = { post: { title: "Test" } };
    const result = parseRedisValue(obj);
    expect(result).toBe(obj);
  });

  it("handles arrays", () => {
    const result = parseRedisValue(JSON.stringify([1, 2, 3]));
    expect(result).toEqual([1, 2, 3]);
  });
});

describe("sanitizeTelegramPost", () => {
  it("escapes HTML entities", () => {
    const result = sanitizeTelegramPost('<b>bold</b> & "quoted"');
    expect(result).toBe('&lt;b&gt;bold&lt;/b&gt; &amp; "quoted"');
  });
});

describe("formatChannelPost", () => {
  it("sanitizes and appends signature", () => {
    const result = formatChannelPost("<b>Post</b>", "my-slug");
    expect(result).toContain("&lt;b&gt;Post&lt;/b&gt;");
    expect(result).toContain("/blog/my-slug");
    expect(result).toContain("Гурьянова В.А.");
  });
});

describe("publishPostSchema validation", () => {
  it("accepts valid post", () => {
    const result = publishPostSchema.safeParse({
      title: "Test Article",
      content: "<p>Content</p>",
    });
    expect(result.success).toBe(true);
  });

  it("rejects empty title", () => {
    const result = publishPostSchema.safeParse({
      title: "",
      content: "<p>Content</p>",
    });
    expect(result.success).toBe(false);
  });

  it("rejects oversized title", () => {
    const result = publishPostSchema.safeParse({
      title: "x".repeat(301),
      content: "<p>Content</p>",
    });
    expect(result.success).toBe(false);
  });

  it("rejects missing content", () => {
    const result = publishPostSchema.safeParse({
      title: "Test",
    });
    expect(result.success).toBe(false);
  });

  it("accepts valid type enum", () => {
    const r1 = publishPostSchema.safeParse({ title: "T", content: "C", type: "seo" });
    expect(r1.success).toBe(true);
    const r2 = publishPostSchema.safeParse({ title: "T", content: "C", type: "research" });
    expect(r2.success).toBe(true);
    const r3 = publishPostSchema.safeParse({ title: "T", content: "C", type: "faq" });
    expect(r3.success).toBe(true);
  });

  it("rejects invalid type", () => {
    const result = publishPostSchema.safeParse({ title: "T", content: "C", type: "invalid" });
    expect(result.success).toBe(false);
  });

  it("accepts positive int readTime", () => {
    const result = publishPostSchema.safeParse({ title: "T", content: "C", readTime: 5 });
    expect(result.success).toBe(true);
  });

  it("rejects non-positive readTime", () => {
    const r1 = publishPostSchema.safeParse({ title: "T", content: "C", readTime: 0 });
    expect(r1.success).toBe(false);
    const r2 = publishPostSchema.safeParse({ title: "T", content: "C", readTime: -1 });
    expect(r2.success).toBe(false);
  });
});

describe("publishBodySchema draftId validation", () => {
  it("accepts valid draftId", () => {
    const result = publishBodySchema.safeParse({
      draftId: "draft-12345",
      post: { title: "T", content: "C" },
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid draftId prefix", () => {
    const result = publishBodySchema.safeParse({
      draftId: "bad-12345",
      post: { title: "T", content: "C" },
    });
    expect(result.success).toBe(false);
  });

  it("allows missing draftId", () => {
    const result = publishBodySchema.safeParse({
      post: { title: "T", content: "C" },
    });
    expect(result.success).toBe(true);
  });
});

describe("publishPost with fake Redis", () => {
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

  it("saves post and creates index", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Test Article", content: "<p>Hello</p>" });
    const result = await publishPost(redis, post);
    expect(result.slug).toBe("test-article");
    expect(store[`post:test-article`]).toBeTruthy();
    expect(store["posts:index"]).toBe(JSON.stringify(["test-article"]));
  });

  it("is idempotent — same slug not duplicated in index", async () => {
    const store: Record<string, unknown> = {
      "posts:index": JSON.stringify(["existing-slug"]),
    };
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Existing Slug", content: "<p>Hello</p>", slug: "existing-slug" });
    await publishPost(redis, post);
    const index = JSON.parse(store["posts:index"] as string);
    expect(index).toEqual(["existing-slug"]);
    expect(index.filter((s: string) => s === "existing-slug").length).toBe(1);
  });

  it("deletes draft when draftId is provided", async () => {
    const store: Record<string, unknown> = {
      "draft-123": JSON.stringify({ post: { title: "T", content: "C" } }),
    };
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "New", content: "<p>Content</p>" });
    await publishPost(redis, post, "draft-123");
    expect(store["draft-123"]).toBeUndefined();
  });

  it("handles index as object (Upstash auto-deserialized)", async () => {
    const store: Record<string, unknown> = {
      "posts:index": ["slug-a"],
    };
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Slug B", content: "<p>Content</p>" });
    await publishPost(redis, post);
    const index = JSON.parse(store["posts:index"] as string);
    expect(index).toEqual(["slug-a", "slug-b"]);
  });

  it("handles null index gracefully", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "First", content: "<p>Content</p>" });
    await publishPost(redis, post);
    expect(store["posts:index"]).toBe(JSON.stringify(["first"]));
  });

  it("concurrent Promise.all publishes different slugs — both in index", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const firstPost = sanitizePost({ title: "Alpha", content: "<p>A</p>" });
    const secondPost = sanitizePost({ title: "Beta", content: "<p>B</p>" });
    await Promise.all([publishPost(redis, firstPost), publishPost(redis, secondPost)]);
    expect(store["post:alpha"]).toBeTruthy();
    expect(store["post:beta"]).toBeTruthy();
    const index = JSON.parse(store["posts:index"] as string);
    expect(index).toEqual(expect.arrayContaining(["alpha", "beta"]));
    expect(index.length).toBe(2);
  });

  it("concurrent publish of same slug — index not duplicated", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Dup", content: "<p>X</p>" });
    await Promise.all([publishPost(redis, post), publishPost(redis, post)]);
    const index = JSON.parse(store["posts:index"] as string);
    expect(index).toEqual(["dup"]);
  });

  it("lock contention throws error when lock held", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    await redis.set("lock:posts:index", "stale-token", { nx: true, ex: 10 });
    const post = sanitizePost({ title: "Locked", content: "<p>X</p>" });
    await expect(publishPost(redis, post)).rejects.toThrow("Could not acquire index lock");
  });

  it("releases the owned lock after publish", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const post = sanitizePost({ title: "Clean", content: "<p>X</p>" });
    await publishPost(redis, post);
    expect(store["lock:posts:index"]).toBeUndefined();
  });

  it("does not release a lock owned by another publisher", async () => {
    const store: Record<string, unknown> = {};
    const redis = fakeRedis(store);
    const originalGet = redis.get;
    redis.get = async (key: string) => {
      const value = await originalGet(key);
      if (key === "posts:index") store["lock:posts:index"] = "another-owner";
      return value;
    };
    const post = sanitizePost({ title: "Clean", content: "<p>X</p>" });
    await publishPost(redis, post);
    expect(store["lock:posts:index"]).toBe("another-owner");
  });
});
