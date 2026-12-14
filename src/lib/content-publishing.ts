import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { slugify, calculateReadTime, esc } from "./utils";

export const DRAFT_PREFIX = "draft-";

export const draftIdSchema = z.string().refine(
  (val) => val.startsWith(DRAFT_PREFIX) && val.length > DRAFT_PREFIX.length,
  { message: "draftId must start with 'draft-'" }
);

export function validateDraftId(val: unknown): val is string {
  return typeof val === "string" && val.startsWith(DRAFT_PREFIX) && val.length > DRAFT_PREFIX.length;
}

export function assertDraftId(val: unknown): string {
  if (!validateDraftId(val)) {
    throw new Error("Invalid draftId: must start with 'draft-'");
  }
  return val;
}

const postTypeEnum = z.enum(["seo", "research", "faq"]);

export const publishPostSchema = z.object({
  title: z.string().min(1, "Заполните title").max(300),
  content: z.string().min(1).max(100_000),
  slug: z.string().max(200).optional(),
  excerpt: z.string().max(500).optional(),
  keywords: z.array(z.string().max(100)).optional(),
  type: postTypeEnum.optional(),
  publishedAt: z.string().max(20).optional(),
  readTime: z.number().int().positive().optional(),
  image: z.string().max(500).optional(),
});

export const publishBodySchema = z.object({
  draftId: draftIdSchema.optional(),
  post: publishPostSchema,
  telegramPost: z.string().max(4000).optional(),
});

export function safeJsonLd(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export interface RawPost {
  title?: string;
  content?: string;
  slug?: string;
  excerpt?: string;
  keywords?: string[];
  type?: string;
  publishedAt?: string;
  readTime?: number;
  image?: string;
}

export interface SanitizedPost {
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  keywords: string[];
  type: "seo" | "research" | "faq";
  publishedAt: string;
  updatedAt: string;
  readTime: number;
  image?: string;
}

export function normalizeArticleContent(value: string): string {
  const content = value.trim();
  if (!content || /<\/?[a-z][^>]*>/i.test(content)) return value;
  return content.split(/\n\s*\n/).map((paragraph) => {
    const escaped = sanitizeHtml(paragraph.trim(), { allowedTags: [] }).replace(/\r?\n/g, "<br>");
    return `<p>${escaped}</p>`;
  }).join("");
}

export function sanitizeImageUrl(value?: string): string | undefined {
  const image = value?.trim();
  if (!image) return undefined;
  if (/^\/(?!\/)[^\s]*$/.test(image)) return image;
  try {
    const url = new URL(image);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function sanitizePost(raw: RawPost): SanitizedPost {
  const now = new Date().toISOString().split("T")[0];
  const rawSlug = (raw.slug && raw.slug.trim()) ? raw.slug : (raw.title || "");
  const slug = slugify(rawSlug);
  const title = sanitizeHtml((raw.title || "").trim(), { allowedTags: [] });
  const excerpt = sanitizeHtml((raw.excerpt || "").trim(), { allowedTags: [] });
  const content = sanitizeHtml(normalizeArticleContent(raw.content || ""), {
    allowedTags: [...sanitizeHtml.defaults.allowedTags.filter((tag) => tag !== "h1"), "img", "h2"],
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      a: ["href", "name", "target", "rel"],
    },
  });
  const keywords = Array.isArray(raw.keywords)
    ? raw.keywords.map((k) => sanitizeHtml(k.trim(), { allowedTags: [] })).filter(Boolean)
    : [];
  if (!title || !content.trim() || !slug) {
    throw new Error("Post title, content and slug must not be empty after sanitization");
  }
  const validatedType = postTypeEnum.safeParse(raw.type);
  return {
    slug,
    title,
    excerpt,
    content,
    keywords,
    type: validatedType.success ? validatedType.data : "research",
    publishedAt: raw.publishedAt || now,
    updatedAt: now,
    readTime: raw.readTime || calculateReadTime(raw.content || ""),
    image: sanitizeImageUrl(raw.image),
  };
}

export function parseRedisValue(data: unknown): any {
  if (data === null || data === undefined) return null;
  if (typeof data === "string") {
    try {
      return JSON.parse(data);
    } catch {
      return data;
    }
  }
  return data;
}

export function sanitizeTelegramPost(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatChannelPost(telegramPost: string, slug: string): string {
  const clean = sanitizeTelegramPost(telegramPost);
  return `${clean}\n\n🩺 <b>Гурьянова В.А.</b> — невролог с 49-летним стажем\n<a href="https://doctorguryanova.ru/blog/${slug}">Читать статью на сайте</a>`;
}

interface RedisWithOpts {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

const LOCK_KEY = "lock:posts:index";
const LOCK_EX = 10;
const LOCK_RETRY_MS = 200;
const LOCK_MAX_WAIT_MS = 3000;

async function acquireIndexLock(redis: RedisWithOpts): Promise<string> {
  const token = crypto.randomUUID();
  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  while (Date.now() < deadline) {
    const ok = await redis.set(LOCK_KEY, token, { nx: true, ex: LOCK_EX });
    if (ok !== null) return token;
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
  }
  throw new Error("Could not acquire index lock");
}

async function releaseIndexLock(redis: RedisWithOpts, token: string): Promise<void> {
  const val = await redis.get(LOCK_KEY);
  if (val === token) {
    await redis.del(LOCK_KEY);
  }
}

export async function publishPost(
  redis: RedisWithOpts,
  post: SanitizedPost,
  draftId?: string
): Promise<{ slug: string }> {
  const postKey = `post:${post.slug}`;
  await redis.set(postKey, JSON.stringify(post));

  const lockToken = await acquireIndexLock(redis);
  try {
    const indexRaw = await redis.get("posts:index");
    let index: string[] = [];
    try {
      index = indexRaw
        ? (typeof indexRaw === "string" ? JSON.parse(indexRaw) : indexRaw)
        : [];
    } catch {
      index = [];
    }
    if (!Array.isArray(index)) index = [];
    if (!index.includes(post.slug)) {
      index.push(post.slug);
      await redis.set("posts:index", JSON.stringify(index));
    }
  } finally {
    await releaseIndexLock(redis, lockToken);
  }

  if (draftId) {
    await redis.del(draftId);
  }

  return { slug: post.slug };
}
