import { NextRequest, NextResponse } from "next/server";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorBootstrapPool } from "@/lib/business-director/database";
import { bootstrapFirstBusinessDirectorTenant } from "@/lib/business-director/bootstrap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "OWNER_AUTH_REQUIRED" }, { status: 401 });

  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403 });
  }

  if (process.env.AI_BD_BOOTSTRAP_ENABLED !== "true") {
    return NextResponse.json({ error: "BOOTSTRAP_DISABLED" }, { status: 404 });
  }

  let stage = "database_pool";
  try {
    const pool = getBusinessDirectorBootstrapPool();
    stage = "tenant_transaction";
    const result = await bootstrapFirstBusinessDirectorTenant(pool, owner);
    return NextResponse.json(result, { status: result.status === "created" ? 201 : 409 });
  } catch (error) {
    const databaseCode = typeof error === "object" && error !== null && "code" in error
      && typeof error.code === "string" ? error.code : null;
    const errorName = error instanceof Error ? error.name : "UnknownError";

    // Deliberately omit error.message and all connection details: database errors
    // can contain SQL, identifiers, or connection metadata.
    console.error("[AI_BD_BOOTSTRAP_FAILED]", { stage, errorName, databaseCode });
    return NextResponse.json({
      error: "BOOTSTRAP_FAILED",
      stage,
      databaseCode,
    }, { status: 503 });
  }
}
