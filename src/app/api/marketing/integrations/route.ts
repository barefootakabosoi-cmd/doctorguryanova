import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { previewGuard } from "@/lib/preview-guard";
import { getIntegrationsData } from "@/lib/marketing/integrations";
import { getIntegrationCredentials, removeIntegrationCredentials, saveIntegrationCredentials, createOAuthState, putOAuthState } from "@/lib/marketing/integration-vault";

export const dynamic = "force-dynamic";

const providerSchema = z.enum(["yandex-metrika", "yandex-direct", "yandex-webmaster", "google-search-console"]);
const saveSchema = z.object({
  action: z.literal("save"),
  provider: providerSchema,
  credentials: z.record(z.string(), z.string().max(4000)),
});
const startGoogleSchema = z.object({ action: z.literal("start-google-oauth") });

function safeStatus(credentials: Record<string, string> | null) {
  return { configured: Boolean(credentials && Object.values(credentials).some(Boolean)) };
}

export async function GET() {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const [data, metrika, direct, webmaster, google] = await Promise.all([
      getIntegrationsData(),
      getIntegrationCredentials("yandex-metrika"),
      getIntegrationCredentials("yandex-direct"),
      getIntegrationCredentials("yandex-webmaster"),
      getIntegrationCredentials("google-search-console"),
    ]);
    const configured = {
      "yandex-metrika": safeStatus(metrika),
      "yandex-direct": safeStatus(direct),
      "yandex-webmaster": safeStatus(webmaster),
      "google-search-console": safeStatus(google),
    };
    return NextResponse.json({ ...data, configured });
  } catch {
    return NextResponse.json({ error: "Не удалось прочитать настройки интеграций." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const body = await req.json();
    const start = startGoogleSchema.safeParse(body);
    if (start.success) {
      const credentials = await getIntegrationCredentials("google-search-console");
      if (!credentials?.clientId || !credentials.clientSecret) {
        return NextResponse.json({ error: "Сначала сохраните Client ID и Client Secret Google." }, { status: 400 });
      }
      const state = createOAuthState();
      const redirectTo = "https://doctorguryanova.ru/admin/marketing/integrations?google=connected";
      await putOAuthState(state, { provider: "google-search-console", redirectTo });
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.searchParams.set("client_id", credentials.clientId);
      url.searchParams.set("redirect_uri", "https://doctorguryanova.ru/api/integrations/google/callback");
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", "https://www.googleapis.com/auth/webmasters.readonly");
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
      url.searchParams.set("state", state);
      return NextResponse.json({ authorizationUrl: url.toString() });
    }

    const parsed = saveSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Проверьте параметры подключения." }, { status: 400 });
    const { provider, credentials } = parsed.data;
    const required: Record<string, string[]> = {
      "yandex-metrika": ["token", "counterId"],
      "yandex-direct": ["token"],
      "yandex-webmaster": ["token"],
      "google-search-console": ["clientId", "clientSecret", "siteUrl"],
    };
    for (const key of required[provider]) {
      if (!credentials[key]?.trim()) return NextResponse.json({ error: "Не заполнены обязательные поля подключения." }, { status: 400 });
    }
    if (provider === "yandex-metrika" && !/^\d{1,20}$/.test(credentials.counterId)) {
      return NextResponse.json({ error: "ID счётчика должен содержать только цифры." }, { status: 400 });
    }
    if (provider === "google-search-console") {
      try {
        const site = new URL(credentials.siteUrl);
        if (!["http:", "https:"].includes(site.protocol)) throw new Error();
      } catch {
        return NextResponse.json({ error: "Укажите корректный URL свойства Search Console." }, { status: 400 });
      }
    }
    const normalized = Object.fromEntries(Object.entries(credentials).map(([k, v]) => [k, v.trim()]));
    await saveIntegrationCredentials(provider, normalized);
    return NextResponse.json({ ok: true, message: "Настройки сохранены в зашифрованном виде." });
  } catch {
    return NextResponse.json({ error: "Не удалось сохранить подключение. Проверьте доступность хранилища." }, { status: 503 });
  }
}

export async function DELETE(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const provider = providerSchema.parse(req.nextUrl.searchParams.get("provider"));
    await removeIntegrationCredentials(provider);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Не удалось отключить интеграцию." }, { status: 400 });
  }
}
