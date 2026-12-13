import { NextResponse } from "next/server";
import { invalidateCache } from "@/lib/marketing/cache";
import { previewGuard } from "@/lib/preview-guard";

export const dynamic = "force-dynamic";

// POST /api/marketing/refresh — clears only server memory cache
export async function POST() {
  const guard = previewGuard();
  if (guard) return guard;

  invalidateCache();
  return NextResponse.json({
    ok: true,
    message: "Server memory cache cleared",
    timestamp: new Date().toISOString(),
  });
}
