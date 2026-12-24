import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createPostgresTenantRepositoryFactory, PostgresTenantUnitOfWork, PostgresTenantMembershipAuthorizer, PostgresOwnerConsoleReader } from "../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorRuntimePool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Read-only, tenant-scoped Owner Console snapshot. No patient or booking data is queried. */
export async function GET(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) {
    return NextResponse.json({ error: "Unauthorized" }, {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const pool = getBusinessDirectorRuntimePool();
    const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
    const context = await membership.resolveContext(
      request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID(),
    );
    const unitOfWork = new PostgresTenantUnitOfWork(
      pool,
      membership,
      createPostgresTenantRepositoryFactory(),
    );
    const overview = await unitOfWork.runWithConnection(
      context,
      async (_repositories, connection) => new PostgresOwnerConsoleReader(connection).read(context),
    );

    return NextResponse.json({
      status: "ready",
      tenantId: context.tenantId,
      generatedAt: overview.generatedAt,
      overview,
      execution: "disabled",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED") {
      return NextResponse.json({ error: "Owner membership is not active." }, {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED") {
      return NextResponse.json({ error: "Explicit tenant selection is required." }, {
        status: 409,
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (message === "DATABASE_URL_NOT_CONFIGURED") {
      return NextResponse.json({ error: "Database is not configured." }, {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    }
    return NextResponse.json({ error: "Owner Console is not provisioned." }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
