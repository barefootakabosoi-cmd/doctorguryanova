import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { previewGuard } from "@/lib/preview-guard";
import { getAdsData, clearAdsCache } from "@/lib/marketing/ads";
import { getSearchProviderCredentialAccess } from "@/lib/business-director/tenant-search-credentials";
import type { MarketingPeriod } from "@/lib/marketing/types";

export const dynamic = "force-dynamic";

const periodSchema = z.enum(["7d", "30d", "90d"]).default("30d");

export async function GET(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const period = periodSchema.parse(req.nextUrl.searchParams.get("period") || "30d") as MarketingPeriod;
    const credentialAccess = await getSearchProviderCredentialAccess(req);
    const data = await credentialAccess.withYandexDirect(token => getAdsData(period, token, credentialAccess.tenantId))
      ?? await getAdsData(period, null, credentialAccess.tenantId);
    return NextResponse.json(data);
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid period; use 7d, 30d, or 90d" }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "Internal error";
    const status = message === "BUSINESS_DIRECTOR_OWNER_IDENTITY_REQUIRED" ? 401
      : message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
        : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409
          : message.includes("NOT_CONFIGURED") || message.startsWith("CREDENTIAL_") || message.includes("DATABASE") || message.includes("POOL") ? 503 : 500;
    return NextResponse.json({ error: status === 401 ? "UNAUTHORIZED" : status === 403 ? "OWNER_MEMBERSHIP_REQUIRED" : status === 409 ? "TENANT_SELECTION_REQUIRED" : status === 503 ? "SERVICE_UNAVAILABLE" : "INTERNAL_SERVER_ERROR" }, { status, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST() {
  const guard = previewGuard();
  if (guard) return guard;
  clearAdsCache();
  return NextResponse.json({ ok: true, message: "Ads cache cleared" });
}
