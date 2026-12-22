// AI settings API — manage provider configuration
// Supports GigaChat via Vercel env vars (GIGACHAT_CLIENT_ID, GIGACHAT_CLIENT_SECRET)
// and configurable providers via Redis-backed admin settings.
import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { saveSettings, loadSettings, deleteSettings, getPublicSettings } from "@/lib/ai-providers/storage";
import { testProviderConnection } from "@/lib/ai-providers";
import { isMaskedCredential } from "@/lib/ai-providers/medical-filter";
import { validateBaseUrl } from "@/lib/ai-providers/url-validation";
import type { AISettings, AIProviderId } from "@/lib/ai-providers/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function checkAuth(req: NextRequest): boolean {
  return isAdminAuthorized(req);
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode");
  if (mode === "full") {
    const settings = await loadSettings();
    // Check if GigaChat is configured via Vercel env vars as fallback
    const hasVercelGigachat = !!(process.env.GIGACHAT_CLIENT_ID && process.env.GIGACHAT_CLIENT_SECRET);
    const configured = !!(settings || hasVercelGigachat);

    if (!configured) {
      return NextResponse.json({ configured: false, vercelGigachat: false });
    }

    return NextResponse.json({
      configured: true,
      vercelGigachat: hasVercelGigachat && !settings,
      providerId: settings?.providerId || "gigachat",
      model: settings?.model || "GigaChat:latest",
      baseUrl: settings?.baseUrl || "",
      clientId: settings?.clientId ? settings.clientId.slice(0, 4) + "..." : "",
      apiKeyPreview: settings?.apiKey ? settings.apiKey.slice(0, 4) + "..." : "",
      enabled: settings?.enabled ?? true,
      configuredAt: settings?.configuredAt || null,
    });
  }
  const pub = await getPublicSettings();
  return NextResponse.json(pub);
}

export async function POST(req: NextRequest) {
  if (!checkAuth(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json();
  const action = body.action || "save";

  if (action === "test") {
    const existing = await loadSettings();
    // Use provided credentials, fall back to existing or Vercel env vars
    const clientId = body.clientId || existing?.clientId || process.env.GIGACHAT_CLIENT_ID || "";
    const apiKey = body.apiKey || existing?.apiKey || process.env.GIGACHAT_CLIENT_SECRET || "";
    const baseUrl = body.baseUrl || existing?.baseUrl || "";
    const model = body.model || existing?.model || "GigaChat:latest";
    const providerId = body.providerId || existing?.providerId || "gigachat";

    const result = await testProviderConnection(providerId, clientId, apiKey, baseUrl, model);
    return NextResponse.json(result);
  }

  if (action === "save") {
    if (!body.providerId) return NextResponse.json({ error: "Не указан провайдер" }, { status: 400 });

    const existing = await loadSettings();
    const newProvider = body.providerId as AIProviderId;
    const oldProvider = existing?.providerId;

    // --- Provider change detection ---
    // When switching providers, don't carry over credentials from the old provider
    const providerChanged = oldProvider && oldProvider !== newProvider;

    // Resolve clientId
    let clientId = body.clientId || "";
    if (clientId === "" || isMaskedCredential(clientId)) {
      // Only use existing clientId if it belongs to the same provider
      if (providerChanged) {
        clientId = "";
      } else {
        clientId = existing?.clientId || process.env.GIGACHAT_CLIENT_ID || "";
      }
    }

    // Resolve apiKey
    let apiKey = body.apiKey || "";
    if (apiKey === "" || isMaskedCredential(apiKey)) {
      if (providerChanged) {
        // New provider needs its own key
        return NextResponse.json({
          error: "При смене провайдера необходимо ввести новый API-ключ.",
        }, { status: 400 });
      }
      // Keep existing key
      apiKey = existing?.apiKey || process.env.GIGACHAT_CLIENT_SECRET || "";
      if (!apiKey) {
        return NextResponse.json({ error: "API-ключ не настроен. Введите ключ." }, { status: 400 });
      }
    }

    // Resolve model — use default for new provider if not specified
    const model = body.model || (providerChanged ? "" : existing?.model || "");
    const finalModel = model || (newProvider === "gigachat" ? "GigaChat:latest" : "gpt-4o-mini");

    // Validate baseUrl for openai-compatible provider
    const baseUrl = body.baseUrl || (providerChanged ? "" : existing?.baseUrl || "");
    if (newProvider === "openai-compatible" && baseUrl) {
      const urlValidation = await validateBaseUrl(baseUrl);
      if (!urlValidation.valid) {
        return NextResponse.json({ error: urlValidation.error }, { status: 400 });
      }
    }

    const settings: AISettings = {
      providerId: newProvider,
      model: finalModel,
      baseUrl,
      clientId,
      apiKey,
      enabled: body.enabled !== false,
      configuredAt: existing?.configuredAt || new Date().toISOString(),
    };
    await saveSettings(settings);
    return NextResponse.json({ ok: true });
  }

  if (action === "delete") {
    await deleteSettings();
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}

export async function PUT(req: NextRequest) {
  if (!checkAuth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json();
  const settings = await loadSettings();
  if (!settings) return NextResponse.json({ error: "Not configured" }, { status: 400 });
  if (body.action === "toggle") {
    settings.enabled = body.enabled !== false;
    await saveSettings(settings);
    return NextResponse.json({ ok: true, enabled: settings.enabled });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
