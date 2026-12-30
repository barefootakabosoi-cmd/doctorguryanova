import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PostgresTenantMembershipAuthorizer } from "../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorProfileWriterPool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };
const DEFAULT_MAX_INPUT_CHARS = 50000;
const DEFAULT_MAX_OUTPUT_TOKENS = 1800;
type Settings = {
  provider: "gigachat" | "proxyapi";
  model: string;
  maxInputChars: number;
  maxOutputTokens: number;
  scope: "GIGACHAT_API_PERS" | "GIGACHAT_API_B2B" | "GIGACHAT_API_CORP";
};
const defaults: Settings = {
  provider: "gigachat", model: "", maxInputChars: DEFAULT_MAX_INPUT_CHARS,
  maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS, scope: "GIGACHAT_API_PERS",
};
function parseSettings(value: unknown): Settings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
  const v = value as Record<string, unknown>;
  if ((v.provider !== "gigachat" && v.provider !== "proxyapi") ||
      typeof v.model !== "string" || !/^[a-zA-Z0-9._:-]{1,200}$/.test(v.model) ||
      !["GIGACHAT_API_PERS","GIGACHAT_API_B2B","GIGACHAT_API_CORP"].includes(String(v.scope))) return defaults;
  // Preserve bounded technical context settings from older profiles, but never
  // require token prices or financial caps to select and save a model.
  const maxInputChars = Number.isSafeInteger(v.maxInputChars) && Number(v.maxInputChars) > 0 && Number(v.maxInputChars) <= DEFAULT_MAX_INPUT_CHARS
    ? Number(v.maxInputChars) : DEFAULT_MAX_INPUT_CHARS;
  const maxOutputTokens = Number.isSafeInteger(v.maxOutputTokens) && Number(v.maxOutputTokens) > 0 && Number(v.maxOutputTokens) <= 4000
    ? Number(v.maxOutputTokens) : DEFAULT_MAX_OUTPUT_TOKENS;
  return { provider: v.provider, model: v.model, maxInputChars, maxOutputTokens, scope: v.scope as Settings["scope"] };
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
      const result = await connection.query<{ profile: unknown; version: number }>(
        "SELECT profile,version FROM ai_business_director.business_profiles WHERE tenant_id=$1::uuid LIMIT 1", [context.tenantId]);
      const row = result.rows[0];
      if (!row) throw new Error("BUSINESS_PROFILE_NOT_FOUND");
      const profile = typeof row.profile === "string" ? JSON.parse(row.profile) : row.profile;
      const saved = profile && typeof profile === "object" ? (profile as Record<string,unknown>).aiModelSettings : null;
      await connection.query("COMMIT");
      return NextResponse.json({ settings: parseSettings(saved), configured: Boolean(saved), version: Number(row.version) }, { headers: noStore });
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
    if (!settings.model || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) {
      return NextResponse.json({error:"INVALID_MODEL_SETTINGS"},{status:422,headers:noStore});
    }
    const { pool, membership, context } = await ownerContext(request);
    if (context.actor.type !== "owner") return NextResponse.json({error:"OWNER_REQUIRED"},{status:403,headers:noStore});
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT set_config('app.tenant_id',$1,true)", [context.tenantId]);
      await membership.assertActiveMembershipInTransaction(context, connection);
      const current = await connection.query<{profile:unknown;version:number}>(
        "SELECT profile,version FROM ai_business_director.business_profiles WHERE tenant_id=$1::uuid FOR UPDATE",[context.tenantId]);
      const row=current.rows[0];
      if(!row) throw new Error("BUSINESS_PROFILE_NOT_FOUND");
      if(Number(row.version)!==Number(body.expectedVersion)) throw new Error("VERSION_CONFLICT");
      const profile=typeof row.profile==="string"?JSON.parse(row.profile):row.profile;
      const next={...(profile&&typeof profile==="object"?profile as Record<string,unknown>:{}),aiModelSettings:settings};
      const updated=await connection.query("UPDATE ai_business_director.business_profiles SET profile=$2::jsonb,version=version+1,updated_at=now() WHERE tenant_id=$1::uuid AND version=$3",[context.tenantId,JSON.stringify(next),Number(body.expectedVersion)]);
      if(updated.rowCount!==1) throw new Error("VERSION_CONFLICT");
      await connection.query(
        "INSERT INTO ai_business_director.audit_events (tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at) VALUES ($1,'owner',$2,'ai_model_settings.updated','business_profile',$1,$3,$4,now())",
        [context.tenantId,context.actor.id??null,`Owner selected ${settings.provider} model ${settings.model}; no financial caps are configured.`,context.correlationId]);
      await connection.query("COMMIT");
      return NextResponse.json({settings,version:Number(body.expectedVersion)+1,saved:true},{headers:noStore});
    } catch(error) { try{await connection.query("ROLLBACK");}catch{} throw error; }
    finally { connection.release(); }
  } catch(error) {
    const code=error instanceof Error?error.message:"";
    const status=code==="BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED"?403:code==="BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED"||code==="VERSION_CONFLICT"?409:code==="BUSINESS_PROFILE_NOT_FOUND"?404:code==="INVALID_MODEL_SETTINGS"?422:503;
    return NextResponse.json({error:code==="VERSION_CONFLICT"?code:code==="BUSINESS_PROFILE_NOT_FOUND"?code:"MODEL_SETTINGS_SAVE_FAILED"},{status,headers:noStore});
  }
}
