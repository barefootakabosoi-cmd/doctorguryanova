import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { gigachatFetch } from "../../../../../../packages/ai-business-director-model-gateway/src/gigachat-https";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0", "Pragma": "no-cache" } });
}

function constantTimeMatch(actual: string | null, expected: string): boolean {
  if (!actual) return false;
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function decodeBase64Text(value: string): string | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    const decoded = Buffer.from(value, "base64");
    if (decoded.toString("base64").replace(/=+$/, "") !== value.replace(/=+$/, "")) return null;
    const text = decoded.toString("utf8");
    if (!text || !/^[\\x20-\\x7E]+$/.test(text)) return null;
    return text;
  } catch {
    return null;
  }
}

function safeFailureCode(error: unknown): string {
  const causeCode = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  if (typeof causeCode === "string" && /^[A-Z0-9_]{1,64}$/.test(causeCode)) return causeCode;
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return "REQUEST_TIMEOUT";
  if (error instanceof TypeError) return "NETWORK_OR_TLS_ERROR";
  return "REQUEST_FAILED";
}

/**
 * Temporary, preview-only GigaChat credential diagnostic.
 * It never generates content and never returns/logs credentials, access tokens,
 * raw provider error bodies, or request headers.
 */
export async function POST(request: NextRequest) {
  if (process.env.VERCEL_ENV !== "preview") return json({ error: "PREVIEW_ONLY" }, 404);

  const diagnosticToken = process.env.GIGACHAT_DIAGNOSTIC_TOKEN?.trim();
  if (!diagnosticToken || !constantTimeMatch(request.headers.get("x-diagnostic-token"), diagnosticToken)) {
    return json({ error: "UNAUTHORIZED" }, 401);
  }

  const clientId = process.env.GIGACHAT_CLIENT_ID?.trim();
  const clientSecret = process.env.GIGACHAT_CLIENT_SECRET?.trim();
  const scope = process.env.GIGACHAT_SCOPE?.trim() || "GIGACHAT_API_PERS";
  if (!clientId || !clientSecret) return json({ error: "CREDENTIALS_MISSING" }, 503);
  if (!["GIGACHAT_API_PERS", "GIGACHAT_API_B2B", "GIGACHAT_API_CORP"].includes(scope)) {
    return json({ error: "SCOPE_INVALID" }, 503);
  }

  let oauthStatus = 0;
  let models: { status: number; ids: string[] } = { status: 0, ids: [] };
  let balance: { status: number; items?: Array<{ usage: string; value: number }>; note?: string } = { status: 0 };

  try {
    const credentialCandidates: Array<{ format: string; authorization: string }> = [
      {
        format: "client_id_plus_client_secret",
        authorization: Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64"),
      },
    ];
    const decodedSecret = decodeBase64Text(clientSecret);
    if (decodedSecret) {
      if (decodedSecret.startsWith(`${clientId}:`)) {
        credentialCandidates.push({ format: "authorization_key", authorization: clientSecret });
      } else {
        credentialCandidates.push({
          format: "client_id_plus_base64_decoded_secret",
          authorization: Buffer.from(`${clientId}:${decodedSecret}`, "utf8").toString("base64"),
        });
      }
    }

    let oauth: Response | null = null;
    let credentialFormat = credentialCandidates[0].format;
    let oauthPayload: { access_token?: unknown; code?: unknown; message?: unknown } = {};
    for (const candidate of credentialCandidates) {
      credentialFormat = candidate.format;
      oauth = await gigachatFetch("https://ngw.devices.sberbank.ru:9443/api/v2/oauth", {
        method: "POST",
        headers: {
          Authorization: `Basic ${candidate.authorization}`,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          RqUID: randomUUID(),
        },
        body: new URLSearchParams({ scope }),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      oauthStatus = oauth.status;
      oauthPayload = await oauth.json().catch(() => ({})) as {
        access_token?: unknown;
        code?: unknown;
        message?: unknown;
      };
      if (oauth.ok || oauthPayload.code !== 4) break;
    }

    if (!oauth) return json({ error: "OAUTH_REQUEST_NOT_ATTEMPTED" }, 502);
    if (!oauth.ok) {
      const providerCode = typeof oauthPayload.code === "number" && Number.isSafeInteger(oauthPayload.code)
        ? oauthPayload.code
        : typeof oauthPayload.code === "string" && /^[A-Z0-9_.-]{1,64}$/.test(oauthPayload.code)
          ? oauthPayload.code
          : undefined;
      const knownMessages = new Set([
        "scope is empty",
        "scope from db not fully includes consumed scope",
        "scope data format invalid",
        "Can't decode 'Authorization' header",
        "credentials doesn't match db data",
      ]);
      const providerMessage = typeof oauthPayload.message === "string" && knownMessages.has(oauthPayload.message)
        ? oauthPayload.message
        : undefined;
      return json({
        oauth: {
          status: oauthStatus,
          authenticated: false,
          credentialFormat,
          ...(providerCode !== undefined ? { providerCode } : {}),
          ...(providerMessage ? { providerMessage } : {}),
        },
        models,
        balance,
      });
    }

    const tokenBody = oauthPayload as { access_token?: unknown };
    const accessToken = typeof tokenBody.access_token === "string" ? tokenBody.access_token : "";
    if (!accessToken) return json({ oauth: { status: oauthStatus, authenticated: false }, models, balance });

    try {
      const response = await gigachatFetch("https://api.giga.chat/v1/models", {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const payload = await response.json().catch(() => ({})) as { data?: Array<{ id?: unknown }> };
      models = {
        status: response.status,
        ids: response.ok && Array.isArray(payload.data)
          ? payload.data.map(item => typeof item.id === "string" ? item.id : "").filter(Boolean).slice(0, 40)
          : [],
      };
    } catch {
      models = { status: 0, ids: [] };
    }

    try {
      const response = await gigachatFetch("https://api.giga.chat/balance", {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      balance = { status: response.status };
      if (response.ok) {
        const payload = await response.json().catch(() => ({})) as {
          balance?: Array<{ usage?: unknown; value?: unknown }>;
        };
        balance.items = Array.isArray(payload.balance)
          ? payload.balance.map(item => ({
              usage: typeof item.usage === "string" ? item.usage : "unknown",
              value: typeof item.value === "number" ? item.value : Number(item.value ?? 0),
            }))
          : [];
      } else if (response.status === 403) {
        balance.note = "BALANCE_NOT_AVAILABLE_FOR_THIS_TARIFF";
      }
    } catch {
      balance = { status: 0, note: "BALANCE_REQUEST_FAILED" };
    }

    return json({ oauth: { status: oauthStatus, authenticated: true, credentialFormat }, models, balance });
  } catch (error) {
    return json({
      oauth: { status: oauthStatus || 0, authenticated: false },
      models,
      balance,
      error: "DIAGNOSTIC_REQUEST_FAILED",
      errorCode: safeFailureCode(error),
    }, 502);
  }
}
