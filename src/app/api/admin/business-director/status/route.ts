import { NextRequest, NextResponse } from "next/server";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { checkBusinessDirectorDatabase } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    await checkBusinessDirectorDatabase();
    return NextResponse.json({
      status: "connected",
      database: "reachable",
      ownerAuthenticated: true,
      environment: process.env.VERCEL_ENV ?? "unknown",
      migrations: "not_applied",
      tenant: "not_provisioned",
      execution: "disabled",
    });
  } catch (error) {
    const code = error instanceof Error && error.message === "BUSINESS_DIRECTOR_RUNTIME_DATABASE_URL_NOT_CONFIGURED"
      ? "RUNTIME_DATABASE_URL_NOT_CONFIGURED"
      : "DATABASE_UNAVAILABLE";
    return NextResponse.json({
      status: "unavailable",
      code,
      ownerAuthenticated: true,
      environment: process.env.VERCEL_ENV ?? "unknown",
      migrations: "not_applied",
      tenant: "not_provisioned",
      execution: "disabled",
    }, { status: 503 });
  }
}
