import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { previewGuard } from "@/lib/preview-guard";
import { getOverviewData, clearOverviewCache } from "@/lib/marketing/overview";
import type { MarketingPeriod } from "@/lib/marketing/types";

export const dynamic = "force-dynamic";

const periodSchema = z.enum(["7d", "30d", "90d"]).default("30d");

export async function GET(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const period = periodSchema.parse(req.nextUrl.searchParams.get("period") || "30d") as MarketingPeriod;
    const data = await getOverviewData(period);
    return NextResponse.json(data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST() {
  const guard = previewGuard();
  if (guard) return guard;
  clearOverviewCache();
  return NextResponse.json({ ok: true, message: "Overview cache cleared" });
}
