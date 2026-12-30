import { previewGuard } from '@/lib/preview-guard';
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Redis } from "@upstash/redis";
import { checkRateLimit } from "@/lib/rate-limit";
import { fetchWordstat, cacheKey, prepareKeywords, validateRegionIds, type WordstatItem } from "@/lib/wordstat";
import { getSearchProviderCredentialAccess } from "@/lib/business-director/tenant-search-credentials";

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
  if (!process.env.KV_REST_API_URL) {
    return NextResponse.json({ error: "KV_NOT_CONFIGURED" }, { status: 503 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const parsed = inputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "INVALID_INPUT" }, { status: 400 });
  }

  const { regionIds } = parsed.data;
  const keywords = prepareKeywords(parsed.data.keywords);
  if (keywords.length === 0) {
    return NextResponse.json({ error: "KEYWORDS_REQUIRED" }, { status: 400 });
  }

  const regionErr = validateRegionIds(regionIds);
  if (regionErr) {
    return NextResponse.json({ error: regionErr }, { status: 400 });
  }

  try {
    // Direct credentials are tenant-scoped and decrypted only inside this callback.
    // Do not depend on a second, legacy Vercel environment variable.
    const credentialAccess = await getSearchProviderCredentialAccess(req);
    const result = await credentialAccess.withYandexDirect(async token => {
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
          { error: "RATE_LIMIT_EXCEEDED", retryAfter: rl.retryAfter },
          { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
        );
      }

      try {
        const results: WordstatItem[] = await fetchWordstat(token, keywords, regionIds);
        await redis.set(cKey, JSON.stringify(results), { ex: 86400 });
        return NextResponse.json({ results, cached: false, kind: "presence_forecast" });
      } catch {
        return NextResponse.json({ error: "YANDEX_WORDSTAT_REQUEST_FAILED" }, { status: 502 });
      }
    });

    if (!result) {
      return NextResponse.json({ error: "YANDEX_DIRECT_NOT_CONNECTED" }, { status: 503 });
    }
    return result;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "BUSINESS_DIRECTOR_OWNER_IDENTITY_REQUIRED" ? 401
      : message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
        : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409
          : message.startsWith("CREDENTIAL_") || message.includes("DATABASE") || message.includes("POOL") ? 503 : 500;
    const code = status === 401 ? "UNAUTHORIZED"
      : status === 403 ? "OWNER_MEMBERSHIP_REQUIRED"
        : status === 409 ? "TENANT_SELECTION_REQUIRED"
          : status === 503 ? "SERVICE_UNAVAILABLE" : "WORDSTAT_REQUEST_FAILED";
    return NextResponse.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
