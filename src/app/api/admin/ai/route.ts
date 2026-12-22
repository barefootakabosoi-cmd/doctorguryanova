// AI settings API — manage provider configuration
import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { saveSettings, loadSettings, deleteSettings, getPublicSettings } from "@/lib/ai-providers/storage";
import { testProviderConnection } from "@/lib/ai-providers";
import { isMaskedCredential } from "@/lib/ai-providers/medical-filter";
import { validateBaseUrl } from "@/lib/ai-providers/url-validation";
import type { AISettings } from "@/lib/ai-providers/types";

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
    if (!settings) return NextResponse.json({ configured: false });
    // Never expose full clientId or apiKey — only preview first 4 chars
    return NextResponse.json({
      configured: true,
      providerId: settings.providerId,
      model: settings.model,
      baseUrl: settings.baseUrl,
      clientId: settings.clientId ? settings.clientId.slice(0, 4) + "..." : "",
      apiKeyPreview: settings.apiKey ? settings.apiKey.slice(0, 4) + "..." : "",
      enabled: settings.enabled,
      configuredAt: settings.configuredAt,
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
    const result = await testProviderConnection(
      body.providerId, body.clientId || "", body.apiKey || "", body.baseUrl || "", body.model || ""
    );
    return NextResponse.json(result);
  }
  if (action === "save") {
    if (!body.providerId) return NextResponse.json({ error: "Не указан провайдер" }, { status: 400 });

    const existing = await loadSettings();

    // Resolve clientId: use existing if new value is masked/empty
    let clientId = body.clientId || "";
    if (clientId === "" || isMaskedCredential(clientId)) {
      clientId = existing?.clientId || "";
    }

    // Resolve apiKey: use existing if new value is masked/empty
    let apiKey = body.apiKey || "";
    if (apiKey === "" || isMaskedCredential(apiKey)) {
      if (!existing?.apiKey) {
        return NextResponse.json({ error: "Не указан API-ключ. Введите ключ или оставьте существующий." }, { status: 400 });
      }
      apiKey = existing.apiKey;
    }

    // Validate baseUrl for openai-compatible provider
    const baseUrl = body.baseUrl || existing?.baseUrl || "";
    if (body.providerId === "openai-compatible" && baseUrl) {
      const urlValidation = validateBaseUrl(baseUrl);
      if (!urlValidation.valid) {
        return NextResponse.json({ error: urlValidation.error }, { status: 400 });
      }
    }

    const settings: AISettings = {
      providerId: body.providerId,
      model: body.model || existing?.model || "",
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
