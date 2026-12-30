import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRecommendations, saveRecommendationStatus, clearRecommendationsCache } from "@/lib/marketing/recommendations";
import { previewGuard } from "@/lib/preview-guard";
import type { MarketingPeriod, Recommendation } from "@/lib/marketing/types";
import { getSearchProviderCredentialAccess } from "@/lib/business-director/tenant-search-credentials";

export const dynamic = "force-dynamic";

const periodSchema = z.enum(["7d", "30d", "90d"]).default("30d");

export async function GET(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const period = periodSchema.parse(req.nextUrl.searchParams.get("period") || "30d") as MarketingPeriod;
    const credentialAccess = await getSearchProviderCredentialAccess(req);
    const data = await getRecommendations(period, credentialAccess);
    return NextResponse.json(data);
  } catch (error: unknown) {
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
