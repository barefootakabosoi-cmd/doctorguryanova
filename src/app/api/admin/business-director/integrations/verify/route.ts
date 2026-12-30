import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  PostgresCredentialWriterUnitOfWork,
  PostgresTenantMembershipAuthorizer,
  PostgresTenantUnitOfWork,
  createPostgresTenantRepositoryFactory,
  PostgresTenantCredentialVault,
} from "../../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import {
  getBusinessDirectorCredentialWriterPool,
  getBusinessDirectorRuntimePool,
} from "@/lib/business-director/database";
import { SITE_URL } from "@/lib/site";
import { OpenAICompatibleModelProvider } from "../../../../../../../packages/ai-business-director-model-gateway/src/openai-compatible-provider";
import { GigaChatModelProvider } from "../../../../../../../packages/ai-business-director-model-gateway/src/gigachat-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
type Provider = "gigachat" | "yandex-webmaster" | "google-search-console" | "yandex-metrika" | "yandex-direct" | "proxyapi";

function encryptionConfiguration() {
  const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
  const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (!keyId || !keyBase64) throw new Error("CREDENTIAL_VAULT_NOT_CONFIGURED");
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(keyId) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(keyBase64)) {
    throw new Error("CREDENTIAL_ENCRYPTION_KEY_INVALID");
  }
  let bytes = 0;
  try { bytes = atob(keyBase64).length; } catch { bytes = 0; }
  if (bytes !== 32) throw new Error("CREDENTIAL_ENCRYPTION_KEY_INVALID");
  return { keyId, keyBase64 };
}

async function yandexJson<T>(url: string, token: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Authorization: `OAuth ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`provider_http_${response.status}`);
  return response.json() as Promise<T>;
}

async function verifyProvider(
  provider: Provider,
  token: string,
  onGigaChatStage?: (stage: "provider_oauth" | "provider_models") => void,
): Promise<{ safeCode?: string; detail: string }> {
  if (provider === "gigachat") {
    const scope: "GIGACHAT_API_PERS" | "GIGACHAT_API_B2B" | "GIGACHAT_API_CORP" =
      process.env.GIGACHAT_SCOPE === "GIGACHAT_API_B2B" || process.env.GIGACHAT_SCOPE === "GIGACHAT_API_CORP"
        ? process.env.GIGACHAT_SCOPE : "GIGACHAT_API_PERS";
    const adapter = new GigaChatModelProvider({
      id: "gigachat", endpoint: "https://api.giga.chat", allowedHosts: ["api.giga.chat"],
      clientCredentials: token, scope, models: ["connection-check"], currency: "RUB", estimateCostMinor: () => 0,
    });
    const catalog = await adapter.verifyConnection(AbortSignal.timeout(15_000), onGigaChatStage);
    return { detail: `GigaChat OAuth и каталог моделей доступны; найдено моделей: ${catalog.modelIds.length}. Генерация не запускалась.` };
  }
  if (provider === "proxyapi") {
    const adapter = new OpenAICompatibleModelProvider({ id: "proxyapi", endpoint: "https://api.proxyapi.ru/openai/v1", allowedHosts: ["api.proxyapi.ru"], apiKey: token, models: ["connection-check"], currency: "RUB", estimateCostMinor: () => 0 });
    const catalog = await adapter.verifyConnection(AbortSignal.timeout(12000));
    return { detail: `ProxyAPI доступен; API вернуло моделей: ${catalog.modelIds.length}. Генерация не запускалась.` };
  }
  if (provider === "yandex-webmaster") {
    const user = await yandexJson<{ user_id?: number }>("https://api.webmaster.yandex.net/v4/user", token);
    if (!user.user_id) throw new Error("yandex_user_id_missing");
    const payload = await yandexJson<{ hosts?: Array<{ host_id?: string; ascii_host_url?: string; unicode_host_url?: string }> }>(
      `https://api.webmaster.yandex.net/v4/user/${user.user_id}/hosts`, token,
    );
    const expected = new URL(SITE_URL).hostname.replace(/^www\./, "");
    const host = (payload.hosts ?? []).find(item => {
      try {
        const candidate = item.ascii_host_url || item.unicode_host_url || "";
        return new URL(candidate).hostname.replace(/^www\./, "") === expected;
      } catch { return false; }
    });
    if (!host?.host_id) throw new Error("yandex_site_not_found");
    return { detail: "Доступ к подтверждённой площадке Яндекс Вебмастера есть." };
  }

  if (provider === "yandex-metrika") {
    const payload = await yandexJson<{ counters?: Array<{ id?: number; site?: string; name?: string }> }>(
      "https://api-metrika.yandex.net/management/v1/counters", token,
    );
    const expected = new URL(SITE_URL).hostname.replace(/^www\./, "");
    const counter = (payload.counters ?? []).find(item => {
      if (!item.id || !item.site) return false;
      try {
        const candidate = item.site.includes("://") ? item.site : `https://${item.site}`;
        return new URL(candidate).hostname.replace(/^www\./, "") === expected;
      } catch { return false; }
    });
    if (!counter?.id) throw new Error("metrika_site_counter_not_found");
    return { detail: `Доступ к Яндекс Метрике подтверждён; найден счётчик сайта doctorguryanova.ru (ID ${counter.id}).` };
  }

  if (provider === "yandex-direct") {
    const response = await fetch("https://api.direct.yandex.com/json/v5/campaigns", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Accept-Language": "ru",
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        method: "get",
        params: { SelectionCriteria: {}, FieldNames: ["Id", "Name", "State"] },
      }),
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`direct_http_${response.status}`);
    const payload = await response.json() as { error?: { error_code?: number }; result?: { Campaigns?: unknown[] } };
    if (payload.error) throw new Error(`direct_api_error_${payload.error.error_code ?? "unknown"}`);
    return { detail: `Доступ к статистике Директа подтверждён; получено кампаний: ${payload.result?.Campaigns?.length ?? 0}.` };
  }

  throw new Error("unsupported_provider");
}

async function verifyGoogle(credentials: { clientId: string; clientSecret: string; refreshToken: string }): Promise<{ detail: string }> {
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (!tokenResponse.ok) throw new Error(`google_oauth_http_${tokenResponse.status}`);
  const tokenPayload = await tokenResponse.json() as { access_token?: string };
  if (!tokenPayload.access_token) throw new Error("google_access_token_missing");

  const sitesResponse = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
    headers: { Authorization: `Bearer ${tokenPayload.access_token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (!sitesResponse.ok) throw new Error(`google_sites_http_${sitesResponse.status}`);
  const sites = await sitesResponse.json() as { siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }> };
  const expected = new URL(SITE_URL).hostname.replace(/^www\./, "");
  const allowedProperties = new Set([
    `https://${expected}/`,
    `https://www.${expected}/`,
    `sc-domain:${expected}`,
  ]);
  const match = (sites.siteEntry ?? []).find(site =>
    typeof site.siteUrl === "string" && allowedProperties.has(site.siteUrl.toLowerCase()),
  );
  if (!match) throw new Error("google_property_not_found");
  return { detail: `Google Search Console доступен; уровень доступа: ${match.permissionLevel ?? "подтверждён"}.` };
}

export async function POST(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403, headers: noStore });
  }
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return NextResponse.json({ error: "INVALID_CONTENT_TYPE" }, { status: 415, headers: noStore });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 10_000) {
    return NextResponse.json({ error: "REQUEST_TOO_LARGE" }, { status: 413, headers: noStore });
  }
  const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
  let stage = "owner_context";
  let provider: Provider | null = null;
  let integrationId = "";
  try {
    const body = await request.json() as Record<string, unknown>;
    const requestedProvider = body.provider;
    if (requestedProvider !== "gigachat" && requestedProvider !== "yandex-webmaster" && requestedProvider !== "google-search-console" &&
        requestedProvider !== "yandex-metrika" && requestedProvider !== "yandex-direct" && requestedProvider !== "proxyapi") {
      return NextResponse.json({ error: "UNSUPPORTED_INTEGRATION_PROVIDER" }, { status: 422, headers: noStore });
    }
    provider = requestedProvider;

    const runtimePool = getBusinessDirectorRuntimePool();
    const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await runtimeMembership.resolveContext(correlationId);
    stage = "integration_lookup";
    const readUow = new PostgresTenantUnitOfWork(runtimePool, runtimeMembership, createPostgresTenantRepositoryFactory());
    const integration = await readUow.run(context, async repositories => {
      const matches = (await repositories.integrations.list(context)).filter(item => item.provider === provider);
      if (matches.length !== 1) throw new Error("INTEGRATION_NOT_REGISTERED");
      return matches[0];
    });
    integrationId = integration.id;

    stage = "credential_vault_read";
    const credentialPool = getBusinessDirectorCredentialWriterPool();
    const credentialMembership = new PostgresTenantMembershipAuthorizer(credentialPool, owner.subject);
    const vault = new PostgresTenantCredentialVault(
      new PostgresCredentialWriterUnitOfWork(credentialPool, credentialMembership),
      context,
      encryptionConfiguration(),
    );

    let detail = "";
    if (provider === "google-search-console") {
      detail = await vault.withOAuthClientCredentials({
        tenantId: context.tenantId,
        integrationId: integration.id,
        provider,
        callback: async credentials => (await verifyGoogle(credentials)).detail,
      });
    } else {
      // GigaChat and ProxyAPI credentials are stored as provider_api_key envelopes.
      // Read with the matching purpose/AAD; GigaChat's adapter performs OAuth
      // and the read-only model catalog check using the saved Sber Authorization Key.
      detail = await vault.withApiKey({
        tenantId: context.tenantId,
        integrationId: integration.id,
        provider,
        callback: async token => (await verifyProvider(
          provider as Provider,
          token,
          nextStage => { stage = nextStage; },
        )).detail,
      }, nextStage => { stage = nextStage; });
    }

    stage = "connection_state_write";
    await new PostgresCredentialWriterUnitOfWork(credentialPool, credentialMembership).run(context, async (_store, connection) => {
      const updated = await connection.query(
        `UPDATE ai_business_director.integration_instances
         SET status='connected', connected_at=COALESCE(connected_at,now()), last_verified_at=now()
         WHERE tenant_id=$1::uuid AND id=$2::uuid`,
        [context.tenantId, integration.id],
      );
      if (updated.rowCount !== 1) throw new Error("CONNECTION_STATE_WRITE_FAILED");
      await connection.query(
        `INSERT INTO ai_business_director.audit_events
          (id,tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at)
         VALUES ($1,$2::uuid,'owner',$3,'integration.connection_verified','integration',$4,$5,$6,now())`,
        [randomUUID(), context.tenantId, context.actor.id ?? null, integration.id, `${provider} read-only API verification succeeded.`, correlationId],
      );
    });

    return NextResponse.json({ provider, state: "healthy", detail, checkedAt: new Date().toISOString() }, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const safeCode = /^[a-z0-9_.-]{1,64}$/.test(message) ? message : "provider_check_failed";
    if (provider && integrationId) {
      try {
        const pool = getBusinessDirectorCredentialWriterPool();
        const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
        const runtimePool = getBusinessDirectorRuntimePool();
        const context = await new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject).resolveContext(correlationId);
        await new PostgresCredentialWriterUnitOfWork(pool, membership).run(context, async (_store, connection) => {
          await connection.query(
            `UPDATE ai_business_director.integration_instances
             SET status='degraded', last_verified_at=now()
             WHERE tenant_id=$1::uuid AND id=$2::uuid`,
            [context.tenantId, integrationId],
          );
        });
      } catch { /* Keep the provider failure response independent of secondary status-write errors. */ }
    }
    const status = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409 : 502;
    const databaseCode = typeof (error as { code?: unknown })?.code === "string" &&
      /^[0-9A-Z]{5}$/.test((error as { code: string }).code)
      ? (error as { code: string }).code : undefined;
    const code = message === "INTEGRATION_NOT_REGISTERED" ? "INTEGRATION_NOT_REGISTERED"
      : message === "CREDENTIAL_VAULT_NOT_CONFIGURED" ? "CREDENTIAL_VAULT_NOT_CONFIGURED"
        : stage === "credential_envelope_read" || stage === "credential_decrypt" ? "CREDENTIALS_NOT_AVAILABLE"
          : stage === "connection_state_write" ? "CONNECTION_STATE_WRITE_FAILED"
            : stage === "provider_api_check" ? "PROVIDER_API_CHECK_FAILED" : safeCode;
    const diagnostic = message === "Provider credentials are not connected." ? "credential_envelope_missing"
      : message === "Credential decryption failed; identity, integrity, or key mismatch." ? "credential_decryption_failed"
        : message === "Unsupported credential envelope or key version." ? "credential_key_version_mismatch"
          : message === "credential_vault_tenant_authorization_failed" ? "credential_tenant_authorization_failed"
            : databaseCode === "42501" ? "credential_database_permission_denied"
              : databaseCode === "42P01" || databaseCode === "42703" ? "credential_database_schema_mismatch"
                : databaseCode === "08000" || databaseCode === "08003" || databaseCode === "08006" ? "credential_database_connection_failed"
                  : message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? "owner_membership_rejected"
                    : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? "tenant_selection_required"
                      : /^gigachat_(?:oauth|models)_[a-z0-9_]{1,48}$/.test(message) ? message
                      : stage === "provider_api_check" && /^direct_http_[0-9]{3}$/.test(message)
                    ? message
                    : stage === "provider_api_check" && /^direct_api_error_[0-9]{1,12}$/.test(message)
                      ? message
                      : stage === "provider_api_check" && typeof (error as { code?: unknown })?.code === "string" &&
                        /^[A-Z0-9_]{3,64}$/.test((error as { code: string }).code)
                        ? (error as { code: string }).code : "unclassified";
    console.error("[business-director] integration verification failed", {
      provider, code, stage, diagnostic,
      errorName: error instanceof Error ? error.name.slice(0, 80) : "NonErrorThrown", correlationId,
    });
    return NextResponse.json({ provider, state: "failed", error: code, checkedAt: new Date().toISOString() }, { status, headers: noStore });
  }
}
