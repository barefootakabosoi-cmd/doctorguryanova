import { NextRequest, NextResponse } from "next/server";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorBootstrapPool } from "@/lib/business-director/database";
import { bootstrapFirstBusinessDirectorTenant } from "@/lib/business-director/bootstrap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (process.env.AI_BD_BOOTSTRAP_ENABLED !== "true") {
    return NextResponse.json({ error: "Bootstrap is disabled." }, { status: 404 });
  }
  try {
    const result = await bootstrapFirstBusinessDirectorTenant(getBusinessDirectorBootstrapPool(), owner);
    return NextResponse.json(result, { status: result.status === "created" ? 201 : 409 });
  } catch (error) {
    const code = error instanceof Error && error.message === "BUSINESS_DIRECTOR_BOOTSTRAP_DATABASE_URL_NOT_CONFIGURED"
      ? "BOOTSTRAP_DATABASE_NOT_CONFIGURED" : "BOOTSTRAP_FAILED";
    return NextResponse.json({ error: code }, { status: 503 });
  }
}