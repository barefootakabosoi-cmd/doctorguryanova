import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  PostgresBusinessEconomicsUnitOfWork,
  PostgresTenantMembershipAuthorizer,
} from "../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorProfileWriterPool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function responseError(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED") return ["OWNER_MEMBERSHIP_REQUIRED", 403] as const;
  if (code === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED") return ["TENANT_SELECTION_REQUIRED", 409] as const;
  if (code === "BUSINESS_DIRECTOR_PROFILE_WRITER_DATABASE_URL_NOT_CONFIGURED") return ["PROFILE_WRITER_NOT_CONFIGURED", 503] as const;
  if (code === "business_profile_not_found") return ["BUSINESS_PROFILE_NOT_FOUND", 404] as const;
  if (code === "business_profile_version_conflict") return ["VERSION_CONFLICT", 409] as const;
  if (code === "business_economics_record_invalid" || code === "business_economics_tenant_mismatch") return ["ECONOMICS_DATA_INVALID", 503] as const;
  if (code === "business_economics_future_period") return ["FUTURE_PERIOD_NOT_ALLOWED", 422] as const;
  if (code.startsWith("business_economics_")) return ["INVALID_ECONOMICS", 422] as const;
  return ["ECONOMICS_UNAVAILABLE", 503] as const;
}

async function getOwnerContext(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return null;
  const pool = getBusinessDirectorProfileWriterPool();
  const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
  const context = await membership.resolveContext(
    request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID(),
  );
  return { pool, membership, context };
}

export async function GET(request: NextRequest) {
  if (!getBusinessDirectorOwnerIdentity(request)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const auth = await getOwnerContext(request);
    if (!auth) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    const unitOfWork = new PostgresBusinessEconomicsUnitOfWork(auth.pool, auth.membership);
    const snapshot = await unitOfWork.run(auth.context, repository => repository.get(auth.context));
    if (!snapshot) return NextResponse.json({ error: "BUSINESS_PROFILE_NOT_FOUND" }, { status: 404 });
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const [code, status] = responseError(error);
    return NextResponse.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } });
  }
}

export async function PUT(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403 });
  }

  try {
    const body = await request.json() as Record<string, unknown>;
    const numericFields = [
      "monthlyRevenueMinor", "variableCostsMinor", "fixedCostsMinor",
      "marketingCostsMinor", "newCustomers", "expectedVersion",
    ];
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        numericFields.some(key => !Number.isSafeInteger(body[key]) || Number(body[key]) < 0) ||
        typeof body.periodStart !== "string" || typeof body.periodEnd !== "string") {
      return NextResponse.json({ error: "INVALID_ECONOMICS" }, { status: 422 });
    }
    const auth = await getOwnerContext(request);
    if (!auth) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    const unitOfWork = new PostgresBusinessEconomicsUnitOfWork(auth.pool, auth.membership);
    const snapshot = await unitOfWork.run(auth.context, repository => repository.save(
      auth.context,
      {
        periodStart: body.periodStart as string,
        periodEnd: body.periodEnd as string,
        monthlyRevenueMinor: body.monthlyRevenueMinor as number,
        variableCostsMinor: body.variableCostsMinor as number,
        fixedCostsMinor: body.fixedCostsMinor as number,
        marketingCostsMinor: body.marketingCostsMinor as number,
        newCustomers: body.newCustomers as number,
      },
      body.expectedVersion as number,
    ));
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const [code, status] = responseError(error);
    return NextResponse.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
