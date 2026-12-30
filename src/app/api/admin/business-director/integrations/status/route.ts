import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  PostgresTenantMembershipAuthorizer,
  PostgresTenantUnitOfWork,
  createPostgresTenantRepositoryFactory,
} from "../../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorRuntimePool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const providers = new Set([
  "google-search-console",
  "yandex-webmaster",
  "yandex-metrika",
  "yandex-direct",
]);

export async function GET(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });

  const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
  try {
    const pool = getBusinessDirectorRuntimePool();
    const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
    const context = await membership.resolveContext(correlationId);
    const unitOfWork = new PostgresTenantUnitOfWork(pool, membership, createPostgresTenantRepositoryFactory());
    const connections = await unitOfWork.run(context, async repositories =>
      (await repositories.integrations.list(context))
        .filter(item => providers.has(item.provider))
        .map(item => ({
          provider: item.provider,
          status: item.status,
          ...(item.lastVerifiedAt ? { lastVerifiedAt: item.lastVerifiedAt } : {}),
        })),
    );

    return NextResponse.json({ connections, checkedAt: new Date().toISOString() }, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409 : 503;
    const code = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? "OWNER_MEMBERSHIP_REQUIRED"
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? "TENANT_SELECTION_REQUIRED"
        : "INTEGRATION_STATUS_UNAVAILABLE";
    return NextResponse.json({ error: code }, { status, headers: noStore });
  }
}
