import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// --- Mocks (top-level, before any source imports) ---

vi.mock("next/server", () => {
  class NextResponseMock {
    body: string;
    status: number;
    headers: Record<string, string>;

    constructor(body: string, init?: { status?: number; headers?: Record<string, string> }) {
      this.body = body;
      this.status = init?.status ?? 200;
      this.headers = init?.headers ?? {};
    }

    static json(data: unknown, init?: { status?: number }) {
      return new NextResponseMock(JSON.stringify(data), init) as any;
    }

    static next() {
      return "next" as any;
    }
  }
  return { NextResponse: NextResponseMock };
});

vi.mock("../src/lib/preview-guard", () => ({
  isPreviewDeployment: vi.fn(() => false),
}));

import { middleware } from "../src/middleware";
import { isPreviewDeployment } from "../src/lib/preview-guard";

const SAME_ORIGIN = "https://doctorguryanova.ru";
const basicValid = `Basic ${Buffer.from("admin:pass").toString("base64")}`;
const basicWrong = `Basic ${Buffer.from("admin:wrongpass").toString("base64")}`;

function makeReq(path: string, auth?: string, options: { method?: string; origin?: string } = {}) {
  const headers: Record<string, string> = {};
  if (auth) headers.authorization = auth;
  if (options.origin) headers.origin = options.origin;
  return {
    method: options.method || "GET",
    nextUrl: { pathname: path, origin: SAME_ORIGIN },
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  } as any;
}

describe("marketing auth", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASS = "pass";
    process.env.ADMIN_API_SECRET = "api-secret";
    process.env.VERCEL_ENV = "development"; // non-preview so Preview Guard doesn't interfere
    vi.mocked(isPreviewDeployment).mockReturnValue(false);
  });

  afterEach(() => {
    vi.mocked(isPreviewDeployment).mockReturnValue(false);
    process.env = originalEnv;
  });

  // --- No auth → 401 ---

  it("returns 401 for /admin/marketing without auth", () => {
    const res = middleware(makeReq("/admin/marketing"));
    expect(res.status).toBe(401);
  });

  it("returns 401 for /api/marketing/ads without auth", () => {
    const res = middleware(makeReq("/api/marketing/ads"));
    expect(res.status).toBe(401);
  });

  // --- Correct Basic → allowed (GET) ---

  it("allows /admin/marketing GET with valid Basic auth", () => {
    const res = middleware(makeReq("/admin/marketing", basicValid));
    expect(res).toBe("next");
  });

  it("allows /api/marketing/ads GET with valid Basic auth", () => {
    const res = middleware(makeReq("/api/marketing/ads", basicValid));
    expect(res).toBe("next");
  });

  // --- Wrong Basic → 401 ---

  it("returns 401 for /admin/marketing with wrong Basic password", () => {
    const res = middleware(makeReq("/admin/marketing", basicWrong));
    expect(res.status).toBe(401);
  });

  it("returns 401 for /api/marketing/ads with wrong Basic password", () => {
    const res = middleware(makeReq("/api/marketing/ads", basicWrong));
    expect(res.status).toBe(401);
  });

  // --- POST with Basic but no CSRF → 403 ---

  it("denies POST to /admin/marketing with Basic auth and no origin (CSRF)", () => {
    const res = middleware(makeReq("/admin/marketing", basicValid, { method: "POST" }));
    expect(res.status).toBe(403);
  });

  it("denies POST to /api/marketing/ads with Basic auth and no origin (CSRF)", () => {
    const res = middleware(makeReq("/api/marketing/ads", basicValid, { method: "POST" }));
    expect(res.status).toBe(403);
  });

  // --- POST with Basic and same-origin → allowed ---

  it("allows POST to /admin/marketing with Basic and same-origin", () => {
    const res = middleware(makeReq("/admin/marketing", basicValid, { method: "POST", origin: SAME_ORIGIN }));
    expect(res).toBe("next");
  });

  it("allows POST to /api/marketing/ads with Basic and same-origin", () => {
    const res = middleware(makeReq("/api/marketing/ads", basicValid, { method: "POST", origin: SAME_ORIGIN }));
    expect(res).toBe("next");
  });

  // --- VERCEL_ENV is restored after test ---

  it("restores VERCEL_ENV after test run", () => {
    expect(process.env.VERCEL_ENV).toBe("development");
  });
});
