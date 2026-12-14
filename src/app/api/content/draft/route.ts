import { previewGuard } from '@/lib/preview-guard';
import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { validateDraftId, parseRedisValue } from "@/lib/content-publishing";
import { z } from "zod";

export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

const draftPutSchema = z.object({
  post: z.object({
    title: z.string().max(300).optional(),
    slug: z.string().max(200).optional(),
    excerpt: z.string().max(500).optional(),
    content: z.string().max(100_000).optional(),
    keywords: z.array(z.string().max(100)).optional(),
    image: z.string().max(500).optional(),
    type: z.enum(["seo", "research", "faq"]).optional(),
    publishedAt: z.string().max(20).optional(),
    readTime: z.number().int().positive().optional(),
  }).optional(),
  titles: z.record(z.string(), z.string()).optional(),
  telegramPost: z.string().max(4000).optional(),
});

function draftResponse(data: any, status: number = 200) {
  return NextResponse.json(data, { status });
}

function err(msg: string, status: number = 400) {
  return NextResponse.json({ error: msg }, { status });
}

// POST: create a new empty draft, or create a draft from a published post (?republish=slug)
export async function POST(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;

  try {
    const republishSlug = req.nextUrl.searchParams.get("republish");

    if (!process.env.KV_REST_API_URL) {
      return err("KV not configured", 500);
    }

    let draftData: any = {
      post: { title: "", slug: "", excerpt: "", content: "", keywords: [], image: "" },
      telegramPost: "",
      titles: {},
      createdAt: new Date().toISOString(),
    };

    if (republishSlug) {
      const postRaw = await redis.get("post:" + republishSlug);
      if (!postRaw) {
        return err("Published post not found: " + republishSlug, 404);
      }
      const published = typeof postRaw === "string" ? JSON.parse(postRaw) : postRaw;
      draftData = {
        post: {
          title: published.title || "",
          slug: published.slug || "",
          excerpt: published.excerpt || "",
          content: published.content || "",
          keywords: Array.isArray(published.keywords) ? published.keywords : [],
          image: published.image || "",
          type: published.type || "research",
          publishedAt: published.publishedAt || "",
          readTime: published.readTime || undefined,
        },
        telegramPost: "",
        titles: {},
        republishSource: republishSlug,
        createdAt: new Date().toISOString(),
      };
    }

    const draftId = "draft-" + Date.now();
    await redis.set(draftId, JSON.stringify(draftData), { ex: 86400 * 7 });

    const indexRaw = await redis.get("drafts:index");
    let index: string[] = [];
    try {
      index = indexRaw ? (typeof indexRaw === "string" ? JSON.parse(indexRaw) : indexRaw) : [];
    } catch { index = []; }
    if (!Array.isArray(index)) index = [];
    index.unshift(draftId);
    await redis.set("drafts:index", JSON.stringify(index));

    return draftResponse({ success: true, draftId, post: draftData.post });
  } catch (error: any) {
    console.error("[draft POST] error:", error);
    return err(error.message || "Internal error", 500);
  }
}

// GET: get single draft (?draftId=...) or list all drafts (?list=drafts)
export async function GET(req: NextRequest) {
  const listMode = req.nextUrl.searchParams.get("list");

  if (listMode === "drafts") {
    if (!process.env.KV_REST_API_URL) {
      return err("KV not configured", 503);
    }
    try {
      const indexRaw = await redis.get("drafts:index");
      let index: string[] = [];
      try {
        index = indexRaw ? (typeof indexRaw === "string" ? JSON.parse(indexRaw) : indexRaw) : [];
      } catch { index = []; }
      if (!Array.isArray(index)) index = [];

      const drafts = [];
      for (const draftId of index) {
        try {
          const raw = await redis.get(draftId);
          if (raw) {
            const data = typeof raw === "string" ? JSON.parse(raw) : raw;
            drafts.push({
              draftId,
              title: data?.post?.title || "",
              updatedAt: data?.updatedAt || data?.createdAt || "",
            });
          }
        } catch { /* skip */ }
      }
      return draftResponse({ drafts });
    } catch (error: any) {
      console.error("[draft list] error:", error);
      return err("Не удалось загрузить черновики", 503);
    }
  }

  // Single draft
  const draftId = req.nextUrl.searchParams.get("draftId");
  if (!draftId || !validateDraftId(draftId)) {
    return err("draftId required and must start with 'draft-'", 400);
  }
  if (!process.env.KV_REST_API_URL) {
    return err("KV not configured", 500);
  }
  try {
    const data = await redis.get(draftId);
    if (!data) {
      return err("Draft not found", 404);
    }
    const parsed = parseRedisValue(data);
    return draftResponse(parsed);
  } catch (error: any) {
    console.error("[draft GET] error:", error);
    return err(error.message, 500);
  }
}

// PUT: update an existing draft
export async function PUT(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const body = await req.json();
    const draftId = body.draftId || req.nextUrl.searchParams.get("draftId");
    if (!draftId || !validateDraftId(draftId)) {
      return err("draftId required and must start with 'draft-'", 400);
    }
    if (!process.env.KV_REST_API_URL) {
      return err("KV not configured", 500);
    }

    const parsed = draftPutSchema.safeParse(body);
    if (!parsed.success) {
      return err(parsed.error.issues[0]?.message || "Invalid data", 400);
    }

    const existing = await redis.get(draftId);
    if (!existing) {
      return err("Draft not found", 404);
    }
    const draft = parseRedisValue(existing);
    const updates = parsed.data;

    if (updates.post) {
      draft.post = { ...(draft.post || {}), ...updates.post };
    }
    if (updates.titles) {
      draft.titles = { ...(draft.titles || {}), ...updates.titles };
    }
    if (updates.telegramPost !== undefined) {
      draft.telegramPost = updates.telegramPost;
    }
    draft.updatedAt = new Date().toISOString();

    await redis.set(draftId, JSON.stringify(draft), { ex: 86400 * 7 });
    return draftResponse({ success: true });
  } catch (error: any) {
    return err(error.message, 500);
  }
}
