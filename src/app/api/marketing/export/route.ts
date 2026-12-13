import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { previewGuard } from "@/lib/preview-guard";
import { exportCsv, type ExportSection } from "@/lib/marketing/export";
import type { MarketingPeriod } from "@/lib/marketing/types";

export const dynamic = "force-dynamic";

const sectionSchema = z.enum(["overview", "seo", "content", "ads", "conversions", "queries", "pages"]);
const periodSchema = z.enum(["7d", "30d", "90d"]).default("30d");

export async function GET(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const sectionRaw = req.nextUrl.searchParams.get("section");
    if (!sectionRaw) {
      return NextResponse.json({ error: "section query param required: overview|seo|content|ads|conversions|queries|pages" }, { status: 400 });
    }

    const section = sectionSchema.parse(sectionRaw) as ExportSection;
    const period = periodSchema.parse(req.nextUrl.searchParams.get("period") || "30d") as MarketingPeriod;

    const { csv, filename } = await exportCsv(section, period);

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-cache",
      },
    });
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message || "Invalid params" }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
