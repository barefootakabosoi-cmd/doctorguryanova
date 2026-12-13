import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRecommendations, saveRecommendationStatus, clearRecommendationsCache } from "@/lib/marketing/recommendations";
import { previewGuard } from "@/lib/preview-guard";
import type { MarketingPeriod, Recommendation } from "@/lib/marketing/types";

export const dynamic = "force-dynamic";

const periodSchema = z.enum(["7d", "30d", "90d"]).default("30d");

export async function GET(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const period = periodSchema.parse(req.nextUrl.searchParams.get("period") || "30d") as MarketingPeriod;
    const data = await getRecommendations(period);
    return NextResponse.json(data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST() {
  const guard = previewGuard();
  if (guard) return guard;
  clearRecommendationsCache();
  return NextResponse.json({ ok: true, message: "Recommendations cache cleared" });
}

// PATCH — сохранить статус рекомендации
export async function PATCH(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;

  try {
    if (!process.env.KV_REST_API_URL) {
      return NextResponse.json({ error: "Redis not configured — cannot save recommendation status" }, { status: 503 });
    }

    const json = await req.json();
    const { id, status } = json as { id?: string; status?: string };
    if (!id || !status) {
      return NextResponse.json({ error: "id and status are required" }, { status: 400 });
    }
    if (!["new", "in-progress", "done", "dismissed"].includes(status)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }
    if (id.length > 200) {
      return NextResponse.json({ error: "id слишком длинный (макс. 200 символов)" }, { status: 400 });
    }

    await saveRecommendationStatus(id, status as Recommendation["status"]);
    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
