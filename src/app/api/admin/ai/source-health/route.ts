import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { buildMarketingContext } from "@/lib/ai-providers/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const context = await buildMarketingContext("30d");
    return NextResponse.json({
      generatedAt: context.generatedAt,
      sources: Object.entries(context.sourceQuality).map(([id, quality]) => ({
        id,
        ...quality,
      })),
    }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json(
      { error: "Не удалось получить состояние источников." },
      { status: 503 },
    );
  }
}
