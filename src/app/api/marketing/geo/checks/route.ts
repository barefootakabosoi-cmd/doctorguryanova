import { NextResponse } from "next/server";
import { previewGuard } from "@/lib/preview-guard";
import { parseBody } from "@/lib/validation";
import { geoCheckInputSchema, saveGeoCheck } from "@/lib/geo/geo-data";

export const dynamic = "force-dynamic";

/**
 * POST /api/marketing/geo/checks
 * Сохраняет ручную GEO-проверку администратора.
 * Валидация через Zod, только HTTPS URLs, никаких PII.
 */
export async function POST(request: Request) {
  const guard = previewGuard();
  if (guard) return guard;

  const parsed = await parseBody(request, geoCheckInputSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const { check, summary } = await saveGeoCheck(parsed.data);
    return NextResponse.json({ check, summary }, { status: 201 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    if (message === "Redis not configured") {
      return NextResponse.json({ error: "Redis not configured" }, { status: 503 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
