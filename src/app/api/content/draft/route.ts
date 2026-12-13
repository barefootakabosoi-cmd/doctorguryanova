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
    excerpt: z.string().max(500).optional(),
    content: z.string().max(100_000).optional(),
    keywords: z.array(z.string().max(100)).optional(),
  }).optional(),
  titles: z.record(z.string(), z.string()).optional(),
  telegramPost: z.string().max(4000).optional(),
});

export async function PUT(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const body = await req.json();
    const draftId = body.draftId || req.nextUrl.searchParams.get("draftId");
    if (!draftId || !validateDraftId(draftId)) {
      return NextResponse.json({ error: "draftId required and must start with 'draft-'" }, { status: 400 });
    }
    if (!process.env.KV_REST_API_URL) {
      return NextResponse.json({ error: "KV not configured" }, { status: 500 });
    }

    const parsed = draftPutSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid data" }, { status: 400 });
    }

    const existing = await redis.get(draftId);
    if (!existing) {
      return NextResponse.json({ error: "Draft not found" }, { status: 404 });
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

    await redis.set(draftId, JSON.stringify(draft), { ex: 86400 * 7 });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const draftId = req.nextUrl.searchParams.get("draftId");
    if (!draftId || !validateDraftId(draftId)) {
      return NextResponse.json({ error: "draftId required and must start with 'draft-'" }, { status: 400 });
    }
    if (!process.env.KV_REST_API_URL) {
      return NextResponse.json({ error: "KV not configured" }, { status: 500 });
    }
    const data = await redis.get(draftId);
    if (!data) {
      return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    }
    const parsed = parseRedisValue(data);
    return NextResponse.json(parsed);
  } catch (error: any) {
    console.error("[draft] error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
