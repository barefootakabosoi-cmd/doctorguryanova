import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PostgresTenantMembershipAuthorizer } from "../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { checkBusinessDirectorDatabase, getBusinessDirectorRuntimePool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const database = await checkBusinessDirectorDatabase();
    let tenant: "provisioned" | "not_provisioned" | "selection_required" = "not_provisioned";
    if (database.migrationsApplied) {
      try {
        await new PostgresTenantMembershipAuthorizer(
          getBusinessDirectorRuntimePool(),
          owner.subject,
        ).resolveContext(randomUUID());
        tenant = "provisioned";
      } catch (membershipError) {
        const membershipCode = membershipError instanceof Error ? membershipError.message : "";
        if (membershipCode === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED") {
          tenant = "selection_required";
        } else if (membershipCode !== "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED") {
          throw membershipError;
        }
      }
    }

    return NextResponse.json({
      status: "connected",
      database: "reachable",
      ownerAuthenticated: true,
      environment: process.env.VERCEL_ENV ?? "unknown",
      migrations: database.migrationsApplied ? "applied" : "not_applied",
      migrationCount: database.migrationCount,
      tenant,
      bootstrapAvailable: process.env.AI_BD_BOOTSTRAP_ENABLED === "true"
        && Boolean(process.env.AI_BD_BOOTSTRAP_DATABASE_URL?.trim()),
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
