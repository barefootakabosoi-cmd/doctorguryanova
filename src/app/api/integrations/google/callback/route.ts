import { NextRequest, NextResponse } from "next/server";
import { previewGuard } from "@/lib/preview-guard";
import { consumeOAuthState, getIntegrationCredentials, saveIntegrationCredentials } from "@/lib/marketing/integration-vault";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  const url = new URL("/admin/marketing/integrations", req.url);
  const error = req.nextUrl.searchParams.get("error");
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (error || !code || !state) {
    url.searchParams.set("oauth_error", "google_denied");
    return NextResponse.redirect(url);
  }
  try {
    const stateData = await consumeOAuthState(state);
    if (!stateData) {
      url.searchParams.set("oauth_error", "invalid_state");
      return NextResponse.redirect(url);
    }
    const credentials = await getIntegrationCredentials("google-search-console");
    if (!credentials?.clientId || !credentials.clientSecret) throw new Error("Missing OAuth client configuration");
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        redirect_uri: "https://doctorguryanova.ru/api/integrations/google/callback",
        grant_type: "authorization_code",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error("Google token exchange failed");
    const payload = await response.json() as { refresh_token?: string };
    if (!payload.refresh_token && !credentials.refreshToken) throw new Error("Google did not return a refresh token");
    await saveIntegrationCredentials("google-search-console", {
      ...credentials,
      ...(payload.refresh_token ? { refreshToken: payload.refresh_token } : {}),
    });
    return NextResponse.redirect(new URL(stateData.redirectTo));
  } catch {
    url.searchParams.set("oauth_error", "google_exchange_failed");
    return NextResponse.redirect(url);
  }
}
