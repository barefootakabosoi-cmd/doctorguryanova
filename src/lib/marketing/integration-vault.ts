import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { Redis } from "@upstash/redis";

type Provider = "yandex-metrika" | "yandex-direct" | "yandex-webmaster" | "google-search-console";
type Credentials = Record<string, string>;

const PREFIX = "marketing:integrations:v1:";
const STATE_PREFIX = "marketing:oauth-state:v1:";
const STATE_TTL_SECONDS = 600;

function redis(): Redis {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error("Защищённое хранилище интеграций недоступно.");
  return new Redis({ url, token });
}

function encryptionKey(): Buffer {
  const secret = process.env.ADMIN_API_SECRET;
  if (!secret || secret.length < 24) {
    throw new Error("Хранилище интеграций не инициализировано: требуется действующий ADMIN_API_SECRET.");
  }
  return Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.from("doctorguryanova-integrations-v1"), Buffer.from("credentials-encryption"), 32));
}

function encrypt(value: Credentials): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: ciphertext.toString("base64") });
}

function decrypt(raw: string): Credentials {
  const envelope = JSON.parse(raw) as { v?: number; iv?: string; tag?: string; data?: string };
  if (envelope.v !== 1 || !envelope.iv || !envelope.tag || !envelope.data) throw new Error("Повреждённая запись интеграции.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(envelope.iv, "base64"));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
  const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
  const parsed = JSON.parse(plain) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Некорректная запись интеграции.");
  return parsed as Credentials;
}

export async function getIntegrationCredentials(provider: Provider): Promise<Credentials | null> {
  const raw = await redis().get<string>(PREFIX + provider);
  if (!raw) return null;
  return decrypt(typeof raw === "string" ? raw : JSON.stringify(raw));
}

export async function saveIntegrationCredentials(provider: Provider, credentials: Credentials): Promise<void> {
  await redis().set(PREFIX + provider, encrypt(credentials));
}

export async function removeIntegrationCredentials(provider: Provider): Promise<void> {
  await redis().del(PREFIX + provider);
}

export async function putOAuthState(state: string, value: { provider: "google-search-console"; redirectTo: string }): Promise<void> {
  await redis().set(STATE_PREFIX + state, JSON.stringify(value), { ex: STATE_TTL_SECONDS });
}

export async function consumeOAuthState(state: string): Promise<{ provider: "google-search-console"; redirectTo: string } | null> {
  if (!/^[a-f0-9]{64}$/.test(state)) return null;
  const key = STATE_PREFIX + state;
  const raw = await redis().eval<string>(`
    local value = redis.call("GET", KEYS[1])
    if value then redis.call("DEL", KEYS[1]) end
    return value
  `, [key], []);
  if (!raw || typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    if (value?.provider !== "google-search-console" || typeof value.redirectTo !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

export function createOAuthState(): string {
  return randomBytes(32).toString("hex");
}

export type IntegrationProvider = Provider;
