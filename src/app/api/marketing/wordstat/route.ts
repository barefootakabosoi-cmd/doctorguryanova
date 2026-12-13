import { previewGuard } from '@/lib/preview-guard';
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Redis } from "@upstash/redis";
import { checkRateLimit } from "@/lib/rate-limit";
import { fetchWordstat, cacheKey, prepareKeywords, validateRegionIds, type WordstatItem } from "@/lib/wordstat";

export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

const inputSchema = z.object({
  keywords: z.array(z.string().min(1).max(4096)).min(1).max(10000),
  regionIds: z.array(z.number().int()).min(1).optional().default([0]),
});

export async function POST(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  const token = process.env.YANDEX_DIRECT_TOKEN;
  if (!token) {
    return NextResponse.json({ error: "Yandex Direct token not configured" }, { status: 503 });
  }
  if (!process.env.KV_REST_API_URL) {
    return NextResponse.json({ error: "KV not configured" }, { status: 503 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = inputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
  }

  const { regionIds } = parsed.data;
  const keywords = prepareKeywords(parsed.data.keywords);
  if (keywords.length === 0) {
    return NextResponse.json({ error: "At least one non-empty keyword required" }, { status: 400 });
  }

  const regionErr = validateRegionIds(regionIds);
  if (regionErr) {
    return NextResponse.json({ error: regionErr }, { status: 400 });
  }

  const cKey = cacheKey(keywords, regionIds);
  const cached = await redis.get(cKey);
  if (cached) {
    let results: unknown;
    try {
      results = typeof cached === "string" ? JSON.parse(cached) : cached;
    } catch {
      results = null;
    }
    if (Array.isArray(results)) {
      return NextResponse.json({ results, cached: true, kind: "presence_forecast" });
    }
  }

  const rl = await checkRateLimit(redis, "wordstat", 20, 60000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded", retryAfter: rl.retryAfter },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

  try {
    const results: WordstatItem[] = await fetchWordstat(token, keywords, regionIds);
    await redis.set(cKey, JSON.stringify(results), { ex: 86400 });
    return NextResponse.json({ results, cached: false, kind: "presence_forecast" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Yandex API error";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
