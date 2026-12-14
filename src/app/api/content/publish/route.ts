import { previewGuard } from '@/lib/preview-guard';
import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { parseBody } from "@/lib/validation";
import {
  publishBodySchema,
  sanitizePost,
  publishPost,
  formatChannelPost,
} from "@/lib/content-publishing";
import { sendTelegramMessage } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

function parseRedisValue(data: unknown): any {
  if (data === null || data === undefined) return null;
  if (typeof data === "string") {
    try { return JSON.parse(data); } catch { return data; }
  }
  return data;
}

// GET: list all published posts
export async function GET(req: NextRequest) {
  const listMode = req.nextUrl.searchParams.get("list");
  if (listMode !== "published") {
    return NextResponse.json({ error: "Use ?list=published" }, { status: 400 });
  }
  if (!process.env.KV_REST_API_URL) {
    return NextResponse.json({ error: "KV not configured" }, { status: 503 });
  }
  try {
    const indexRaw = await redis.get("posts:index");
    let index: string[] = [];
    try {
      index = indexRaw ? (typeof indexRaw === "string" ? JSON.parse(indexRaw) : indexRaw) : [];
    } catch { index = []; }
    if (!Array.isArray(index)) index = [];

    const posts = [];
    for (const slug of index) {
      try {
        const raw = await redis.get("post:" + slug);
        if (raw) {
          const p = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (p && p.title) {
            posts.push({
              slug: p.slug,
              title: p.title,
              excerpt: p.excerpt || "",
              type: p.type || "research",
              publishedAt: p.publishedAt || "",
              updatedAt: p.updatedAt || "",
              readTime: p.readTime || 3,
              keywords: Array.isArray(p.keywords) ? p.keywords : [],
              image: p.image || undefined,
            });
          }
        }
      } catch { /* skip */ }
    }
    // Sort by publishedAt descending
    posts.sort((a: any, b: any) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
    return NextResponse.json({ posts });
  } catch (error: any) {
    console.error("[publish GET] error:", error);
    return NextResponse.json({ error: "Не удалось загрузить публикации" }, { status: 503 });
  }
}

// POST: publish a post (existing logic, kept intact)
export async function POST(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const parsedBody = await parseBody(req, publishBodySchema);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const { draftId, post: rawPost, telegramPost } = body;

    if (!process.env.KV_REST_API_URL) {
      return NextResponse.json({ error: "KV not configured" }, { status: 500 });
    }

    const post = sanitizePost(rawPost);
    await publishPost(redis, post, draftId);

    let telegramPublished: boolean | "skipped" = "skipped";
    const channelId = process.env.TELEGRAM_CHANNEL_ID;
    if (channelId && telegramPost) {
      const channelMsg = formatChannelPost(telegramPost, post.slug);
      const sent = await sendTelegramMessage(channelMsg, {
        chatId: channelId,
        disablePreview: true,
      });
      telegramPublished = sent;
    }

    return NextResponse.json({
      success: true,
      slug: post.slug,
      url: "/blog/" + post.slug,
      telegramPublished,
    });
  } catch (error: any) {
    console.error("[publish] error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
