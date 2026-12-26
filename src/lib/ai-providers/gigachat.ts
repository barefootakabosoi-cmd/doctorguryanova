// GigaChat provider implementation
// Uses existing gigachat.ts lib but with configurable credentials

import https from "https";
import type { ChatMessage } from "./types";

function buildRequestOptions(base: https.RequestOptions): https.RequestOptions {
  const caCert = process.env.GIGACHAT_CA_CERT;

  // Always verify the server certificate. If GigaChat requires a private CA,
  // provide its PEM certificate through GIGACHAT_CA_CERT; otherwise Node.js
  // uses the system trust store. Never disable TLS verification.
  return {
    ...base,
    ...(caCert ? { ca: caCert } : {}),
    rejectUnauthorized: true,
  };
}

function httpsRequest(options: https.RequestOptions, body?: string): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode || 0, data: data ? JSON.parse(data) : null });
        } catch {
          resolve({ status: res.statusCode || 0, data });
        }
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function getAccessToken(clientId: string, clientSecret: string): Promise<string> {
  // GIGACHAT_CLIENT_SECRET may be base64-encoded (as stored in Vercel env vars)
  let decodedSecret = clientSecret;
  try {
    decodedSecret = Buffer.from(clientSecret, "base64").toString("utf8");
  } catch {
    // If not valid base64, use as-is
  }
  // GigaChat Authorization Key = Base64(Client ID:Client Secret).
  const credentials = Buffer.from(`${clientId}:${decodedSecret}`).toString("base64");
  const { status, data } = await httpsRequest(
    buildRequestOptions({
      hostname: "ngw.devices.sberbank.ru",
      port: 9443,
      path: "/api/v2/oauth",
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Authorization: `Basic ${credentials}`,
        RqUID: crypto.randomUUID(),
      },
    }),
    new URLSearchParams({ scope: process.env.GIGACHAT_SCOPE || "GIGACHAT_API_PERS" }).toString()
  );
  if (status !== 200) throw new Error(`GigaChat auth error: ${status}`);
  return data.access_token;
}

async function chatRequest(token: string, body: object): Promise<any> {
  const payload = JSON.stringify(body);
  const { status, data } = await httpsRequest(
    buildRequestOptions({
      hostname: "api.giga.chat",
      port: 443,
      path: "/api/v1/chat/completions",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "Content-Length": Buffer.byteLength(payload),
      },
    }),
    payload
  );
  if (status !== 200) throw new Error(`GigaChat API error: ${status} ${JSON.stringify(data)}`);
  return data;
}

export async function chatCompletion(
  messages: ChatMessage[],
  model: string,
  clientId: string,
  clientSecret: string,
  maxTokens: number = 2048
): Promise<{ content: string }> {
  const token = await getAccessToken(clientId, clientSecret);
  const result = await chatRequest(token, {
    model,
    messages: messages.map(m => ({ role: m.role, content: m.content })),
    temperature: 0.3,
    max_tokens: Math.max(256, Math.min(8192, Math.floor(maxTokens))),
  });
  const content = result.choices?.[0]?.message?.content || "";
  return { content };
}

export async function testConnection(clientId: string, clientSecret: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const token = await getAccessToken(clientId, clientSecret);
    if (!token) return { ok: false, error: "Не удалось получить токен доступа" };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err.message || "Ошибка подключения к GigaChat" };
  }
}
