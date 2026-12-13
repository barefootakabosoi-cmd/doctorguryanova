import { NextResponse } from "next/server";
import { previewGuard } from "@/lib/preview-guard";
import { readGeoData } from "@/lib/geo/geo-data";

export const dynamic = "force-dynamic";

/**
 * GET /api/marketing/geo
 * Возвращает GEO-данные (read-only, не пишет Redis).
 */
export async function GET() {
  const guard = previewGuard();
  if (guard) return guard;

  try {
    const data = await readGeoData();
    return NextResponse.json(data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
