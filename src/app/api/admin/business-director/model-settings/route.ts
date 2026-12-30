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
      typeof v.model !== "string" || !/^[a-zA-Z0-9][-a-zA-Z0-9._:/@+]{0,199}$/.test(v.model.trim()) ||
      !["GIGACHAT_API_PERS","GIGACHAT_API_B2B","GIGACHAT_API_CORP"].includes(String(v.scope))) return defaults;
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
function safeErrorFields(error: unknown) {
  const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = typeof value.code === "string" && /^[A-Z0-9_]{1,32}$/.test(value.code) ? value.code : undefined;
  const constraint = typeof value.constraint === "string" && /^[a-zA-Z0-9_.-]{1,100}$/.test(value.constraint) ? value.constraint : undefined;
  const table = typeof value.table === "string" && /^[a-zA-Z0-9_.-]{1,100}$/.test(value.table) ? value.table : undefined;
  return { errorName: error instanceof Error ? error.name : "UnknownError", ...(code ? { databaseCode: code } : {}), ...(constraint ? { constraint } : {}), ...(table ? { table } : {}) };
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
  const diagnosticId = randomUUID();
  let stage = "request_parse";
  try {
    const body = await request.json() as Record<string,unknown>;
    const rawSettings = body.settings && typeof body.settings === "object" && !Array.isArray(body.settings)
      ? body.settings as Record<string, unknown> : {};
    const rawModel = typeof rawSettings.model === "string" ? rawSettings.model.trim() : "";
    const expectedVersionValid = Number.isSafeInteger(body.expectedVersion) && Number(body.expectedVersion) >= 1;
    const settings = parseSettings({ ...rawSettings, model: rawModel });
    if (!expectedVersionValid) {
      return NextResponse.json({error:"INVALID_EXPECTED_VERSION"},{status:422,headers:noStore});
    }
    if (!rawModel) {
      return NextResponse.json({error:"MODEL_REQUIRED"},{status:422,headers:noStore});
    }
    if (settings.model !== rawModel) {
      return NextResponse.json({error:"INVALID_MODEL_ID_FORMAT"},{status:422,headers:noStore});
    }
    stage = "owner_context";
    const { pool, membership, context } = await ownerContext(request);
    if (context.actor.type !== "owner") return NextResponse.json({error:"OWNER_REQUIRED"},{status:403,headers:noStore});
    stage = "database_connect";
    const connection = await pool.connect();
    try {
      stage = "transaction_begin";
      await connection.query("BEGIN");
      stage = "tenant_context";
      await connection.query("SELECT set_config('app.tenant_id',$1,true)", [context.tenantId]);
      stage = "membership_check";
      await membership.assertActiveMembershipInTransaction(context, connection);
      stage = "profile_lock";
      const current = await connection.query<{profile:unknown;version:number}>(
        "SELECT profile,version FROM ai_business_director.business_profiles WHERE tenant_id=$1::uuid FOR UPDATE",[context.tenantId]);
      const row=current.rows[0];
      if(!row) throw new Error("BUSINESS_PROFILE_NOT_FOUND");
      if(Number(row.version)!==Number(body.expectedVersion)) throw new Error("VERSION_CONFLICT");
      stage = "profile_update";
      const profile=typeof row.profile==="string"?JSON.parse(row.profile):row.profile;
      const next={...(profile&&typeof profile==="object"?profile as Record<string,unknown>:{}),aiModelSettings:settings};
      const updated=await connection.query("UPDATE ai_business_director.business_profiles SET profile=$2::jsonb,version=version+1,updated_at=now() WHERE tenant_id=$1::uuid AND version=$3",[context.tenantId,JSON.stringify(next),Number(body.expectedVersion)]);
      if(updated.rowCount!==1) throw new Error("VERSION_CONFLICT");
      stage = "audit_insert";
      await connection.query(
        "INSERT INTO ai_business_director.audit_events (tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at) VALUES ($1::uuid,'owner',$2::text,'ai_model_settings.updated','business_profile',$5::text,$3::text,$4::text,now())",
        [context.tenantId,context.actor.id??null,`Owner selected ${settings.provider} model ${settings.model}; no financial caps are configured.`,context.correlationId,context.tenantId]);
      stage = "transaction_commit";
      await connection.query("COMMIT");
      return NextResponse.json({settings,version:Number(body.expectedVersion)+1,saved:true},{headers:noStore});
    } catch(error) { try{await connection.query("ROLLBACK");}catch{} throw error; }
    finally { connection.release(); }
  } catch(error) {
    const code=error instanceof Error?error.message:"";
    const status=code==="BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED"?403:code==="BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED"||code==="VERSION_CONFLICT"?409:code==="BUSINESS_PROFILE_NOT_FOUND"?404:code==="INVALID_MODEL_SETTINGS"?422:503;
    const knownCode = ["VERSION_CONFLICT","BUSINESS_PROFILE_NOT_FOUND","BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED","BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED","INVALID_MODEL_SETTINGS","UNAUTHORIZED","OWNER_REQUIRED"].includes(code) ? code : "MODEL_SETTINGS_SAVE_FAILED";
    console.error("[business-director] model settings save failed", {
      diagnosticId, stage, code: knownCode, ...safeErrorFields(error),
    });
    return NextResponse.json({
      error: code==="VERSION_CONFLICT"?code:code==="BUSINESS_PROFILE_NOT_FOUND"?code:"MODEL_SETTINGS_SAVE_FAILED",
      diagnosticId,
    },{status,headers:noStore});
  }
}
