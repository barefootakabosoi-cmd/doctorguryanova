import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { Redis } from "@upstash/redis";
import { executeReadOnlyAgentTool } from "@/lib/ai-agent/executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAILY_RUN_TTL_SECONDS = 60 * 60 * 36;
const DAILY_TOOLS = [
  "get_marketing_overview",
  "run_seo_audit",
  "get_conversion_summary",
] as const;

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const authorization = req.headers.get("authorization") || "";
  const supplied = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  const expectedBuffer = Buffer.from(secret);
  const suppliedBuffer = Buffer.from(supplied);

  return suppliedBuffer.length === expectedBuffer.length
    && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

function getRedis(): Redis | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

/**
 * Protected daily read-only scan.
 * This route is intentionally not scheduled in vercel.json until CRON_SECRET
 * and the production schedule have been explicitly configured.
 */
export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const redis = getRedis();
  if (!redis) {
    return NextResponse.json({ error: "Task storage is not configured." }, { status: 503 });
  }

  const day = new Date().toISOString().slice(0, 10);
  const runId = randomUUID();
  const dedupeKey = `ai:agent:cron:daily:${day}`;

  try {
    // Claim the UTC-day slot before any analytics call. Repeated Vercel
    // invocations cannot create duplicate runs or duplicate task records.
    const claimed = await redis.set(dedupeKey, runId, {
      nx: true,
      ex: DAILY_RUN_TTL_SECONDS,
    });

    if (!claimed) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "A daily marketing scan has already been claimed for this UTC date.",
        date: day,
      });
    }
  } catch {
    // Fail closed: never run analytics if the deduplication claim cannot persist.
    return NextResponse.json({ error: "Could not claim the daily run safely." }, { status: 503 });
  }

  const results: Array<{ tool: string; status: "completed" | "failed"; taskId?: string }> = [];

  for (const tool of DAILY_TOOLS) {
    try {
      const result = await executeReadOnlyAgentTool(tool, { period: "30d" });
      results.push({ tool, status: "completed", taskId: result.taskId });
    } catch {
      // Do not return or log provider payloads, task text, or source data here.
      results.push({ tool, status: "failed" });
    }
  }

  return NextResponse.json({
    ok: results.every(result => result.status === "completed"),
    date: day,
    runId,
    results,
    executionScope: "read_only",
    externalActionsEnabled: false,
  });
}
