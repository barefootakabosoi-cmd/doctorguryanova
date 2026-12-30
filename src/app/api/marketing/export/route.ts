import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { previewGuard } from "@/lib/preview-guard";
import { exportCsv, type ExportSection } from "@/lib/marketing/export";
import type { MarketingPeriod } from "@/lib/marketing/types";
import { getSearchProviderCredentialAccess } from "@/lib/business-director/tenant-search-credentials";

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

    const credentialAccess = await getSearchProviderCredentialAccess(req);
    const { csv, filename } = await exportCsv(section, period, credentialAccess);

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
