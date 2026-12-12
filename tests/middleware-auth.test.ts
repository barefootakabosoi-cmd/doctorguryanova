import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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
    static next() {
      return "next" as any;
    }
  }
  return { NextResponse: NextResponseMock };
});

import { middleware } from "../src/middleware";

function makeReq(path: string, auth?: string): any {
  const headers: Record<string, string> = {};
  if (auth) headers["authorization"] = auth;
  return {
    nextUrl: { pathname: path },
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  };
}

describe("middleware auth", () => {
  const ORIG = process.env;

  beforeEach(() => {
    process.env = { ...ORIG };
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASS = "pass";
    process.env.ADMIN_API_SECRET = "api-secret";
    process.env.CRON_SECRET = "cron-secret";
  });

  afterEach(() => {
    process.env = ORIG;
  });

  it("passes public webhook path", () => {
    const res = middleware(makeReq("/api/telegram/webhook"));
    expect(res).toBe("next");
  });

  it("passes public booking path", () => {
    const res = middleware(makeReq("/api/booking"));
    expect(res).toBe("next");
  });

  it("denies admin without auth", () => {
    const res = middleware(makeReq("/admin"));
    expect(res.status).toBe(401);
  });

  it("allows admin with Basic auth", () => {
    const encoded = Buffer.from("admin:pass").toString("base64");
    const res = middleware(makeReq("/admin", `Basic ${encoded}`));
    expect(res).toBe("next");
  });

  it("allows admin with ADMIN_API_SECRET Bearer", () => {
    const res = middleware(makeReq("/admin", "Bearer api-secret"));
    expect(res).toBe("next");
  });

  it("denies admin with CRON_SECRET Bearer (CRON_SECRET only for /api/cron)", () => {
    const res = middleware(makeReq("/admin", "Bearer cron-secret"));
    expect(res.status).toBe(401);
  });

  it("allows /api/cron with CRON_SECRET", () => {
    const res = middleware(makeReq("/api/cron/cleanup", "Bearer cron-secret"));
    expect(res).toBe("next");
  });

  it("denies /api/cron without auth", () => {
    const res = middleware(makeReq("/api/cron/cleanup"));
    expect(res.status).toBe(401);
  });

  it("allows /api/cron with admin Basic auth", () => {
    const encoded = Buffer.from("admin:pass").toString("base64");
    const res = middleware(makeReq("/api/cron/cleanup", `Basic ${encoded}`));
    expect(res).toBe("next");
  });

  it("denies /api/content without auth", () => {
    const res = middleware(makeReq("/api/content/publish"));
    expect(res.status).toBe(401);
  });

  it("denies /api/telegram/setup without auth", () => {
    const res = middleware(makeReq("/api/telegram/setup"));
    expect(res.status).toBe(401);
  });

  it("denies /api/ai without auth", () => {
    const res = middleware(makeReq("/api/ai/generate"));
    expect(res.status).toBe(401);
  });

  it("denies admin with wrong password", () => {
    const encoded = Buffer.from("admin:wrong").toString("base64");
    const res = middleware(makeReq("/admin", `Basic ${encoded}`));
    expect(res.status).toBe(401);
  });

  it("denies when ADMIN_USER/PASS not configured", () => {
    delete process.env.ADMIN_USER;
    delete process.env.ADMIN_PASS;
    const res = middleware(makeReq("/admin"));
    expect(res.status).toBe(401);
  });
});
