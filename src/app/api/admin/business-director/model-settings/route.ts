import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PostgresTenantMembershipAuthorizer } from "../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorProfileWriterPool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };
type Settings = {
  provider: "gigachat" | "proxyapi";
  model: string;
  inputCostPer1kMinor: number;
  outputCostPer1kMinor: number;
  maximumCostMinor: number;
  maxInputChars: number;
  maxOutputTokens: number;
  scope: "GIGACHAT_API_PERS" | "GIGACHAT_API_B2B" | "GIGACHAT_API_CORP";
};
const defaults: Settings = {
  provider: "gigachat", model: "", inputCostPer1kMinor: 0, outputCostPer1kMinor: 0,
  maximumCostMinor: 0, maxInputChars: 50000, maxOutputTokens: 1800, scope: "GIGACHAT_API_PERS",
};
function parseSettings(value: unknown): Settings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
  const v = value as Record<string, unknown>;
  if ((v.provider !== "gigachat" && v.provider !== "proxyapi") ||
      typeof v.model !== "string" || !/^[a-zA-Z0-9._:-]{1,200}$/.test(v.model) ||
      !["inputCostPer1kMinor","outputCostPer1kMinor","maximumCostMinor","maxInputChars","maxOutputTokens"].every(k => typeof v[k] === "number" && Number.isSafeInteger(v[k]) && Number(v[k]) > 0) ||
      !["GIGACHAT_API_PERS","GIGACHAT_API_B2B","GIGACHAT_API_CORP"].includes(String(v.scope))) return defaults;
  return v as unknown as Settings;
}
async function ownerContext(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) throw new Error("UNAUTHORIZED");
  const pool = getBusinessDirectorProfileWriterPool();
  const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
  const context = await membership.resolveContext(request.headers.get("x-correlation-id")?.slice(0,120) || randomUUID());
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
      const result = await connection.query<{ profile: unknown; version: number; currency: string }>(
        "SELECT profile,version,currency FROM ai_business_director.business_profiles WHERE tenant_id=$1::uuid LIMIT 1", [context.tenantId]);
      const row = result.rows[0];
      if (!row) throw new Error("BUSINESS_PROFILE_NOT_FOUND");
      const profile = typeof row.profile === "string" ? JSON.parse(row.profile) : row.profile;
      const saved = profile && typeof profile === "object" ? (profile as Record<string,unknown>).aiModelSettings : null;
      await connection.query("COMMIT");
      return NextResponse.json({ settings: parseSettings(saved), configured: Boolean(saved), version: Number(row.version), currency: String(row.currency).trim() }, { headers: noStore });
    } catch (error) { try { await connection.query("ROLLBACK"); } catch {} throw error; }
    finally { connection.release(); }
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const status = code === "UNAUTHORIZED" ? 401 : code === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403 : code === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409 : 503;
    return NextResponse.json({ error: code === "UNAUTHORIZED" ? code : "MODEL_SETTINGS_UNAVAILABLE" }, { status, headers: noStore });
  }
}
export async function PUT(request: NextRequest) {
  if (!getBusinessDirectorOwnerIdentity(request)) return NextResponse.json({error:"UNAUTHORIZED"},{status:401,headers:noStore});
  if (request.headers.get("origin") !== request.nextUrl.origin) return NextResponse.json({error:"REQUEST_ORIGIN_REJECTED"},{status:403,headers:noStore});
  try {
    const body = await request.json() as Record<string,unknown>;
    const settings = parseSettings(body.settings);
    if (!settings.model || settings.inputCostPer1kMinor < 1 || settings.outputCostPer1kMinor < 1 || settings.maximumCostMinor < 1 ||
        settings.maximumCostMinor > 100000 || settings.maxInputChars > 50000 || settings.maxOutputTokens > 4000 ||
        !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) {
      return NextResponse.json({error:"INVALID_MODEL_SETTINGS"},{status:422,headers:noStore});
    }
    const { pool, membership, context } = await ownerContext(request);
    if (context.actor.type !== "owner") return NextResponse.json({error:"OWNER_REQUIRED"},{status:403,headers:noStore});
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT set_config('app.tenant_id',$1,true)", [context.tenantId]);
      await membership.assertActiveMembershipInTransaction(context, connection);
      const current = await connection.query<{profile:unknown;version:number;currency:string}>(
        "SELECT profile,version,currency FROM ai_business_director.business_profiles WHERE tenant_id=$1::uuid FOR UPDATE",[context.tenantId]);
      const row=current.rows[0];
      if(!row) throw new Error("BUSINESS_PROFILE_NOT_FOUND");
      if(Number(row.version)!==Number(body.expectedVersion)) throw new Error("VERSION_CONFLICT");
      const profile=typeof row.profile==="string"?JSON.parse(row.profile):row.profile;
      const next={...(profile&&typeof profile==="object"?profile as Record<string,unknown>:{}),aiModelSettings:settings};
      const updated=await connection.query("UPDATE ai_business_director.business_profiles SET profile=$2::jsonb,version=version+1,updated_at=now() WHERE tenant_id=$1::uuid AND version=$3",[context.tenantId,JSON.stringify(next),Number(body.expectedVersion)]);
      if(updated.rowCount!==1) throw new Error("VERSION_CONFLICT");
      const integrations = await connection.query<{id:string}>(
        "SELECT id FROM ai_business_director.integration_instances WHERE tenant_id=$1::uuid AND provider=$2 AND status='connected' AND capabilities @> '[{\"key\":\"model.generate\"}]'::jsonb",
        [context.tenantId,settings.provider]);
      if(integrations.rows.length===1) {
        await connection.query(
          "UPDATE ai_business_director.permission_policies SET max_amount_minor=$3 WHERE tenant_id=$1::uuid AND integration_id=$2::uuid AND capability='model.generate' AND resource_pattern='model-gateway' AND revoked_at IS NULL AND budget_id IS NOT NULL",
          [context.tenantId,integrations.rows[0].id,settings.maximumCostMinor]);
      }
      await connection.query(
        "INSERT INTO ai_business_director.audit_events (tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at) VALUES ($1,'owner',$2,'ai_model_settings.updated','business_profile',$1,$3,$4,now())",
        [context.tenantId,context.actor.id??null,`Owner selected ${settings.provider} model ${settings.model}; spending remains gated by separate budget policy.`,context.correlationId]);
      await connection.query("COMMIT");
      return NextResponse.json({settings,version:Number(body.expectedVersion)+1,currency:String(row.currency).trim(),saved:true},{headers:noStore});
    } catch(error) { try{await connection.query("ROLLBACK");}catch{} throw error; }
    finally { connection.release(); }
  } catch(error) {
    const code=error instanceof Error?error.message:"";
    const status=code==="BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED"?403:code==="BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED"||code==="VERSION_CONFLICT"?409:code==="BUSINESS_PROFILE_NOT_FOUND"?404:code==="INVALID_MODEL_SETTINGS"?422:503;
    return NextResponse.json({error:code==="VERSION_CONFLICT"?code:code==="BUSINESS_PROFILE_NOT_FOUND"?code:"MODEL_SETTINGS_SAVE_FAILED"},{status,headers:noStore});
  }
}
