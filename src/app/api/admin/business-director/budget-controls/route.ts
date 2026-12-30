import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PostgresTenantMembershipAuthorizer } from "../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorProfileWriterPool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };
const providers = ["gigachat", "proxyapi"] as const;
type Provider = typeof providers[number];
type LimitSettings = { enabled: boolean; monthlyLimitMinor: number; dailyLimitMinor: number; warningPercent: 50 | 80 | 90 };
const hardLedgerCeiling = 9_000_000_000_000_000;

function parseLimit(value: unknown): LimitSettings | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.enabled !== "boolean" ||
      !Number.isSafeInteger(v.monthlyLimitMinor) || Number(v.monthlyLimitMinor) < 0 ||
      !Number.isSafeInteger(v.dailyLimitMinor) || Number(v.dailyLimitMinor) < 0 ||
      ![50, 80, 90].includes(Number(v.warningPercent))) return null;
  const monthly = Number(v.monthlyLimitMinor);
  const daily = Number(v.dailyLimitMinor);
  if (v.enabled && (monthly < 1 || daily < 1 || daily > monthly)) return null;
  return { enabled: v.enabled, monthlyLimitMinor: monthly, dailyLimitMinor: daily, warningPercent: Number(v.warningPercent) as 50 | 80 | 90 };
}

async function ownerContext(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) throw new Error("UNAUTHORIZED");
  const pool = getBusinessDirectorProfileWriterPool();
  const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
  const context = await membership.resolveContext(request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID());
  if (context.actor.type !== "owner") throw new Error("OWNER_REQUIRED");
  return { pool, membership, context };
}

export async function GET(request: NextRequest) {
  try {
    const { pool, membership, context } = await ownerContext(request);
    await membership.assertActiveMembership(context);
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT set_config('app.tenant_id',$1,true)", [context.tenantId]);
      await membership.assertActiveMembershipInTransaction(context, connection);
      const profileResult = await connection.query<{profile:unknown;version:number;currency:string;timezone:string}>(
        "SELECT profile,version,currency,timezone FROM ai_business_director.business_profiles WHERE tenant_id=$1::uuid LIMIT 1", [context.tenantId]);
      const profileRow = profileResult.rows[0];
      if (!profileRow) throw new Error("BUSINESS_PROFILE_NOT_FOUND");
      const profile = typeof profileRow.profile === "string" ? JSON.parse(profileRow.profile) : profileRow.profile;
      const saved = profile && typeof profile === "object" ? (profile as Record<string,unknown>).aiBudgetSettings : {};
      const integrationRows = await connection.query<{provider:Provider;id:string}>(
        "SELECT provider,id FROM ai_business_director.integration_instances WHERE tenant_id=$1::uuid AND status='connected' AND provider = ANY($2::text[]) AND capabilities @> '[{\"key\":\"model.generate\"}]'::jsonb",
        [context.tenantId, [...providers]]);
      const budgetRows = await connection.query<{id:string;scope:string}>(
        "SELECT id,scope FROM ai_business_director.budgets WHERE tenant_id=$1::uuid AND scope = ANY($2::text[])", [context.tenantId, providers.map(p => `model-gateway:${p}`), profileRow.timezone]);
      const usageRows = await connection.query<{scope:string;monthly_minor:string;daily_minor:string;monthly_reserved:string;daily_reserved:string}>(
        `SELECT b.scope,
          COALESCE(SUM(l.amount_minor) FILTER (WHERE l.entry_type='settle' AND l.created_at >= (date_trunc('month', now() AT TIME ZONE $3) AT TIME ZONE $3)),0)::text AS monthly_minor,
          COALESCE(SUM(l.amount_minor) FILTER (WHERE l.entry_type='settle' AND l.created_at >= now()-interval '24 hours'),0)::text AS daily_minor,
          COALESCE((SELECT SUM(r.amount_minor) FROM ai_business_director.budget_reservations r WHERE r.tenant_id=b.tenant_id AND r.budget_id=b.id AND r.status='reserved' AND r.created_at >= (date_trunc('month', now() AT TIME ZONE $3) AT TIME ZONE $3)),0)::text AS monthly_reserved,
          COALESCE((SELECT SUM(r.amount_minor) FROM ai_business_director.budget_reservations r WHERE r.tenant_id=b.tenant_id AND r.budget_id=b.id AND r.status='reserved' AND r.created_at >= now()-interval '24 hours'),0)::text AS daily_reserved
         FROM ai_business_director.budgets b
         LEFT JOIN ai_business_director.budget_ledger l ON l.tenant_id=b.tenant_id AND l.budget_id=b.id
         WHERE b.tenant_id=$1::uuid AND b.scope = ANY($2::text[])
         GROUP BY b.tenant_id,b.id,b.scope`,
        [context.tenantId, providers.map(p => `model-gateway:${p}`)]);
      const integrations = new Set(integrationRows.rows.map(row => row.provider));
      const budgets = new Map(budgetRows.rows.map(row => [row.scope.replace("model-gateway:", ""), row.id]));
      const usage = new Map(usageRows.rows.map(row => [row.scope.replace("model-gateway:", ""), {
        monthlySpentMinor: Number(row.monthly_minor), dailySpentMinor: Number(row.daily_minor),
        monthlyReservedMinor: Number(row.monthly_reserved), dailyReservedMinor: Number(row.daily_reserved),
      }]));
      const settings = Object.fromEntries(providers.map(provider => {
        const candidate = saved && typeof saved === "object" ? (saved as Record<string,unknown>)[provider] : null;
        return [provider, parseLimit(candidate) ?? { enabled:false, monthlyLimitMinor:0, dailyLimitMinor:0, warningPercent:80 }];
      }));
      await connection.query("COMMIT");
      return NextResponse.json({
        settings, usage:Object.fromEntries(providers.map(provider => [provider, usage.get(provider) ?? {monthlySpentMinor:0,dailySpentMinor:0,monthlyReservedMinor:0,dailyReservedMinor:0}])),
        connected:Object.fromEntries(providers.map(provider => [provider, integrations.has(provider)])),
        budgetConfigured:Object.fromEntries(providers.map(provider => [provider, budgets.has(provider)])),
        version:Number(profileRow.version), currency:String(profileRow.currency).trim(), timezone:profileRow.timezone,
      }, {headers:noStore});
    } catch(error) { try { await connection.query("ROLLBACK"); } catch {} throw error; }
    finally { connection.release(); }
  } catch(error) {
    const code=error instanceof Error?error.message:"";
    const status=code==="UNAUTHORIZED"?401:code==="OWNER_REQUIRED"||code==="BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED"?403:code==="BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED"?409:503;
    return NextResponse.json({error:code==="UNAUTHORIZED"?code:"BUDGET_SETTINGS_UNAVAILABLE"},{status,headers:noStore});
  }
}

export async function PUT(request: NextRequest) {
  if (!getBusinessDirectorOwnerIdentity(request)) return NextResponse.json({error:"UNAUTHORIZED"},{status:401,headers:noStore});
  if (request.headers.get("origin") !== request.nextUrl.origin) return NextResponse.json({error:"REQUEST_ORIGIN_REJECTED"},{status:403,headers:noStore});
  try {
    const body=await request.json() as Record<string,unknown>;
    const provider=body.provider;
    const settings=parseLimit(body.settings);
    if (!providers.includes(provider as Provider) || !settings || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion)<1 ||
        settings.monthlyLimitMinor>10_000_000_000 || settings.dailyLimitMinor>10_000_000_000) {
      return NextResponse.json({error:"INVALID_BUDGET_SETTINGS"},{status:422,headers:noStore});
    }
    const {pool,membership,context}=await ownerContext(request);
    const connection=await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT set_config('app.tenant_id',$1,true)",[context.tenantId]);
      await membership.assertActiveMembershipInTransaction(context,connection);
      const current=await connection.query<{profile:unknown;version:number;currency:string}>(
        "SELECT profile,version,currency FROM ai_business_director.business_profiles WHERE tenant_id=$1::uuid FOR UPDATE",[context.tenantId]);
      const row=current.rows[0];
      if(!row) throw new Error("BUSINESS_PROFILE_NOT_FOUND");
      if(Number(row.version)!==Number(body.expectedVersion)) throw new Error("VERSION_CONFLICT");
      const profile=typeof row.profile==="string"?JSON.parse(row.profile):row.profile;
      const profileObject=profile&&typeof profile==="object"?profile as Record<string,unknown>:{};
      const model=profileObject.aiModelSettings&&typeof profileObject.aiModelSettings==="object"?profileObject.aiModelSettings as Record<string,unknown>:{};
      const currency=String(row.currency).trim();
      const providerId=provider as Provider;
      const integrations=await connection.query<{id:string}>(
        "SELECT id FROM ai_business_director.integration_instances WHERE tenant_id=$1::uuid AND provider=$2 AND status='connected' AND capabilities @> '[{\"key\":\"model.generate\"}]'::jsonb",
        [context.tenantId,providerId]);
      if(settings.enabled && integrations.rows.length!==1) throw new Error("PROVIDER_NOT_CONNECTED");
      if(settings.enabled && (model.provider!==providerId || typeof model.model!=="string" || !model.model ||
        !Number.isSafeInteger(model.maximumCostMinor) || Number(model.maximumCostMinor)<1)) throw new Error("MODEL_NOT_CONFIGURED");
      const nextBudgets={...(profileObject.aiBudgetSettings&&typeof profileObject.aiBudgetSettings==="object"?profileObject.aiBudgetSettings as Record<string,unknown>:{}),[providerId]:settings};
      const nextProfile={...profileObject,aiBudgetSettings:nextBudgets};
      await connection.query(
        "UPDATE ai_business_director.business_profiles SET profile=$2::jsonb,version=version+1,updated_at=now() WHERE tenant_id=$1::uuid",
        [context.tenantId,JSON.stringify(nextProfile)]);
      if(integrations.rows.length===1) {
        const integrationId=integrations.rows[0].id;
        const existingBudget=await connection.query<{id:string}>(
          "SELECT id FROM ai_business_director.budgets WHERE tenant_id=$1::uuid AND scope=$2 LIMIT 1 FOR UPDATE",
          [context.tenantId,`model-gateway:${providerId}`]);
        let budgetId=existingBudget.rows[0]?.id;
        if(!budgetId) {
          const created=await connection.query<{id:string}>(
            "INSERT INTO ai_business_director.budgets (tenant_id,name,scope,limit_minor,currency,period_start,period_end,status) VALUES ($1,$2,$3,$4,$5,now()-interval '1 day',now()+interval '10 years',$6) RETURNING id",
            [context.tenantId,`AI Business Director — ${providerId}`,`model-gateway:${providerId}`,hardLedgerCeiling,currency,settings.enabled?"active":"paused"]);
          budgetId=created.rows[0]?.id;
        } else {
          await connection.query("UPDATE ai_business_director.budgets SET limit_minor=$3,status=$4 WHERE tenant_id=$1::uuid AND id=$2::uuid",
            [context.tenantId,budgetId,hardLedgerCeiling,settings.enabled?"active":"paused"]);
        }
        const policy=await connection.query<{id:string}>(
          "SELECT id FROM ai_business_director.permission_policies WHERE tenant_id=$1::uuid AND integration_id=$2::uuid AND capability='model.generate' AND resource_pattern='model-gateway' AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
          [context.tenantId,integrationId]);
        if(policy.rows[0]) {
          await connection.query(
            "UPDATE ai_business_director.permission_policies SET enabled=$3,approval_mode='never',max_amount_minor=$4,budget_limit_minor=$5,currency=$6,valid_from=now(),valid_until=NULL,budget_id=$7::uuid WHERE tenant_id=$1::uuid AND id=$2::uuid",
            [context.tenantId,policy.rows[0].id,settings.enabled,Number(model.maximumCostMinor)||1,hardLedgerCeiling,currency,budgetId]);
        } else {
          await connection.query(
            "INSERT INTO ai_business_director.permission_policies (tenant_id,integration_id,capability,resource_pattern,enabled,approval_mode,max_amount_minor,budget_limit_minor,currency,valid_from,created_by,budget_id) VALUES ($1,$2::uuid,'model.generate','model-gateway',$3,'never',$4,$5,$6,now(),$7::uuid,$8::uuid)",
            [context.tenantId,integrationId,settings.enabled,Number(model.maximumCostMinor)||1,hardLedgerCeiling,currency,context.actor.id,budgetId]);
        }
      }
      await connection.query(
        "INSERT INTO ai_business_director.audit_events (tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at) VALUES ($1,'owner',$2,'ai_budget_settings.updated','business_profile',$1,$3,$4,now())",
        [context.tenantId,context.actor.id??null,`Owner configured ${providerId} monthly and rolling-24-hour model spend caps; enabled=${settings.enabled}.`,context.correlationId]);
      await connection.query("COMMIT");
      return NextResponse.json({saved:true,version:Number(body.expectedVersion)+1,settings,enabled:settings.enabled},{headers:noStore});
    } catch(error) { try{await connection.query("ROLLBACK");}catch{} throw error; }
    finally { connection.release(); }
  } catch(error) {
    const code=error instanceof Error?error.message:"";
    const status=code==="BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED"||code==="OWNER_REQUIRED"?403:
      code==="BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED"||code==="VERSION_CONFLICT"?409:
      code==="PROVIDER_NOT_CONNECTED"||code==="MODEL_NOT_CONFIGURED"?409:
      code==="BUSINESS_PROFILE_NOT_FOUND"?404:code==="INVALID_BUDGET_SETTINGS"?422:503;
    const safeCode=["VERSION_CONFLICT","PROVIDER_NOT_CONNECTED","MODEL_NOT_CONFIGURED","BUSINESS_PROFILE_NOT_FOUND"].includes(code)?code:"BUDGET_SETTINGS_SAVE_FAILED";
    return NextResponse.json({error:safeCode},{status,headers:noStore});
  }
}
