import { afterEach, describe, expect, it, vi } from "vitest";
import { getGoogleSearchConsoleData } from "../src/lib/marketing/search-console";
import { getYandexWebmasterData } from "../src/lib/marketing/yandex-webmaster";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("tenant-backed search provider clients", () => {
  it("does not call Google when no tenant credentials are connected", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await getGoogleSearchConsoleData("30d", null);

    expect(result.source.status).toBe("not-configured");
    expect(result.rows).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes Google OAuth and queries the exact available site property", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "google-access-token" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        siteEntry: [{ siteUrl: "sc-domain:doctorguryanova.ru" }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        rows: [{ keys: ["невролог москва"], clicks: 12, impressions: 120, ctr: 0.1, position: 4.2 }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getGoogleSearchConsoleData("30d", {
      clientId: "google-client-id",
      clientSecret: "google-client-secret",
      refreshToken: "google-refresh-token",
      scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
    });

    expect(result.source.status).toBe("ok");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      phrase: "невролог москва",
      clicks: 12,
      impressions: 120,
      position: 4.2,
    });
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain("sc-domain%3Adoctorguryanova.ru");
    expect(JSON.stringify(result)).not.toContain("google-client-secret");
    expect(JSON.stringify(result)).not.toContain("google-refresh-token");
  });

  it("does not call Yandex Webmaster when no tenant token is connected", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await getYandexWebmasterData(null);

    expect(result.source.status).toBe("not-configured");
    expect(result.rows).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("discovers the www host and reads Yandex Webmaster query indicators", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ user_id: 42 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        hosts: [{ host_id: "host-1", ascii_host_url: "https://www.doctorguryanova.ru/" }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        date_from: "2026-12-01",
        date_to: "2026-12-07",
        queries: [{
          query_text: "невролог москва",
          indicators: { TOTAL_SHOWS: 100, TOTAL_CLICKS: 10, AVG_SHOW_POSITION: 3.2 },
        }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getYandexWebmasterData("yandex-access-token");

    expect(result.source.status).toBe("ok");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      phrase: "невролог москва",
      impressions: 100,
      clicks: 10,
      position: 3.2,
      ctr: 0.1,
    });
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: "OAuth yandex-access-token",
    });
  });
});
