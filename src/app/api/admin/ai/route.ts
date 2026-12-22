// AI settings API — manage provider configuration
import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { saveSettings, loadSettings, deleteSettings, getPublicSettings } from "@/lib/ai-providers/storage";
import { testProviderConnection } from "@/lib/ai-providers";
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
    if (!body.apiKey) return NextResponse.json({ error: "Не указан API-ключ" }, { status: 400 });
    const existing = await loadSettings();
    const settings: AISettings = {
      providerId: body.providerId, model: body.model || "",
      baseUrl: body.baseUrl || "", clientId: body.clientId || "",
      apiKey: body.apiKey, enabled: body.enabled !== false,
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
