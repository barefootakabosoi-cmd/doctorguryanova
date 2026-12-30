import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { previewGuard } from "@/lib/preview-guard";
import { getOverviewData, clearOverviewCache } from "@/lib/marketing/overview";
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
    const data = await getOverviewData(period, credentialAccess);
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: "INVALID_PERIOD" }, { status: 400 });
    const message = error instanceof Error ? error.message : "";
    const status = message === "BUSINESS_DIRECTOR_OWNER_IDENTITY_REQUIRED" ? 401
      : message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
        : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409
          : message.includes("NOT_CONFIGURED") || message.startsWith("CREDENTIAL_") || message.includes("DATABASE") || message.includes("POOL") ? 503 : 500;
    const code = status === 401 ? "UNAUTHORIZED"
      : status === 403 ? "OWNER_MEMBERSHIP_REQUIRED"
        : status === 409 ? "TENANT_SELECTION_REQUIRED" : status === 503 ? "SERVICE_UNAVAILABLE" : "INTERNAL_SERVER_ERROR";
    return NextResponse.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST() {
  const guard = previewGuard();
  if (guard) return guard;
  clearOverviewCache();
  return NextResponse.json({ ok: true, message: "Overview cache cleared" });
}
