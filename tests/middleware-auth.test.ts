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

vi.mock("../src/lib/preview-guard", () => ({
  isPreviewDeployment: vi.fn(),
}));

import { middleware } from "../src/middleware";
import { isPreviewDeployment } from "../src/lib/preview-guard";

const SAME_ORIGIN = "https://doctorguryanova.ru";
const CROSS_ORIGIN = "https://evil.example";
const basic = `Basic ${Buffer.from("admin:pass").toString("base64")}`;
const bearer = "Bearer api-secret";

interface RequestOptions {
  method?: string;
  origin?: string;
  secFetchSite?: string;
}

function makeReq(path: string, auth?: string, options: RequestOptions = {}): any {
  const headers: Record<string, string> = {};
  if (auth) headers.authorization = auth;
  if (options.origin) headers.origin = options.origin;
  if (options.secFetchSite) headers["sec-fetch-site"] = options.secFetchSite;
  return {
    method: options.method || "GET",
    nextUrl: { pathname: path, origin: SAME_ORIGIN },
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  };
}

describe("middleware auth", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASS = "pass";
    process.env.ADMIN_API_SECRET = "api-secret";
    process.env.CRON_SECRET = "cron-secret";
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it.each(["/api/telegram/webhook", "/api/booking", "/api/payment/create", "/api/payment/webhook"])(
    "passes public path %s",
    (path) => {
      expect(middleware(makeReq(path, undefined, { method: "POST" }))).toBe("next");
    }
  );

  it("denies admin without auth", () => {
    expect(middleware(makeReq("/admin")).status).toBe(401);
  });

  it("allows admin GET with Basic auth", () => {
    expect(middleware(makeReq("/admin", basic))).toBe("next");
  });

  it("allows admin with ADMIN_API_SECRET Bearer", () => {
    expect(middleware(makeReq("/admin", bearer))).toBe("next");
  });

  it("denies admin with CRON_SECRET Bearer", () => {
    expect(middleware(makeReq("/admin", "Bearer cron-secret")).status).toBe(401);
  });

  it("allows cron with CRON_SECRET", () => {
    expect(middleware(makeReq("/api/cron/generate", "Bearer cron-secret"))).toBe("next");
  });

  it("denies cron without auth", () => {
    expect(middleware(makeReq("/api/cron/generate")).status).toBe(401);
  });

  it("allows cron GET with admin Basic auth", () => {
    expect(middleware(makeReq("/api/cron/generate", basic))).toBe("next");
  });

  it.each(["/api/content/publish", "/api/admin/schedule", "/api/ai/generate", "/api/telegram/setup"])(
    "denies protected path %s without auth",
    (path) => {
      expect(middleware(makeReq(path)).status).toBe(401);
    }
  );

  it("denies admin with wrong password", () => {
    const wrong = `Basic ${Buffer.from("admin:wrong").toString("base64")}`;
    expect(middleware(makeReq("/admin", wrong)).status).toBe(401);
  });

  it("denies when admin credentials are not configured", () => {
    delete process.env.ADMIN_USER;
    delete process.env.ADMIN_PASS;
    expect(middleware(makeReq("/admin")).status).toBe(401);
  });
});

describe("middleware CSRF protection", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASS = "pass";
    process.env.ADMIN_API_SECRET = "api-secret";
    process.env.CRON_SECRET = "cron-secret";
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "denies Basic %s without origin evidence",
    (method) => {
      expect(middleware(makeReq("/api/content/publish", basic, { method })).status).toBe(403);
    }
  );

  it.each(["/admin", "/api/content/publish", "/api/admin/schedule", "/api/ai/generate", "/api/telegram/setup"])(
    "allows Basic POST to %s with same-origin Origin",
    (path) => {
      const response = middleware(makeReq(path, basic, { method: "POST", origin: SAME_ORIGIN }));
      expect(response).toBe("next");
    }
  );

  it("allows Basic POST with Sec-Fetch-Site same-origin", () => {
    const response = middleware(makeReq("/api/content/publish", basic, {
      method: "POST",
      secFetchSite: "same-origin",
    }));
    expect(response).toBe("next");
  });

  it.each([CROSS_ORIGIN, "null", "not-a-url"])("denies Basic POST with Origin %s", (origin) => {
    const response = middleware(makeReq("/api/content/publish", basic, { method: "POST", origin }));
    expect(response.status).toBe(403);
  });

  it("denies Basic POST with cross-site Sec-Fetch-Site", () => {
    const response = middleware(makeReq("/api/content/publish", basic, {
      method: "POST",
      secFetchSite: "cross-site",
    }));
    expect(response.status).toBe(403);
  });

  it("denies Basic POST with same-site but without same-origin evidence", () => {
    const response = middleware(makeReq("/api/content/publish", basic, {
      method: "POST",
      secFetchSite: "same-site",
    }));
    expect(response.status).toBe(403);
  });

  it("allows Bearer POST without Origin for automation", () => {
    expect(middleware(makeReq("/api/content/publish", bearer, { method: "POST" }))).toBe("next");
  });

  it.each([{ origin: CROSS_ORIGIN }, { secFetchSite: "cross-site" }])(
    "denies Bearer POST with explicit cross-site evidence %j",
    (options) => {
      const response = middleware(makeReq("/api/content/publish", bearer, { method: "POST", ...options }));
      expect(response.status).toBe(403);
    }
  );

  it("allows cron Bearer POST without Origin", () => {
    const response = middleware(makeReq("/api/cron/generate", "Bearer cron-secret", { method: "POST" }));
    expect(response).toBe("next");
  });

  it("denies cron Bearer POST from a cross-site Origin", () => {
    const response = middleware(makeReq("/api/cron/generate", "Bearer cron-secret", {
      method: "POST",
      origin: CROSS_ORIGIN,
    }));
    expect(response.status).toBe(403);
  });

  it("allows Basic cron POST only with same-origin evidence", () => {
    expect(middleware(makeReq("/api/cron/generate", basic, { method: "POST" })).status).toBe(403);
    expect(middleware(makeReq("/api/cron/generate", basic, {
      method: "POST",
      origin: SAME_ORIGIN,
    }))).toBe("next");
  });
});

describe("middleware preview guard", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASS = "pass";
    process.env.ADMIN_API_SECRET = "api-secret";
    process.env.CRON_SECRET = "cron-secret";
    vi.mocked(isPreviewDeployment).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(isPreviewDeployment).mockReturnValue(false);
    process.env = originalEnv;
  });

  it("blocks POST to API route in preview", () => {
    const res = middleware(makeReq("/api/booking", undefined, { method: "POST" }));
    expect(res.status).toBe(503);
  });

  it("blocks PUT to API route in preview", () => {
    const res = middleware(makeReq("/api/content/draft", basic, { method: "PUT", origin: SAME_ORIGIN }));
    expect(res.status).toBe(503);
  });

  it("blocks PATCH to API route in preview", () => {
    const res = middleware(makeReq("/api/content/publish", basic, { method: "PATCH", origin: SAME_ORIGIN }));
    expect(res.status).toBe(503);
  });

  it("blocks DELETE to API route in preview", () => {
    const res = middleware(makeReq("/api/content/cleanup", bearer, { method: "DELETE" }));
    expect(res.status).toBe(503);
  });

  it("blocks POST to admin in preview", () => {
    const res = middleware(makeReq("/admin", basic, { method: "POST", origin: SAME_ORIGIN }));
    expect(res.status).toBe(503);
  });

  it("blocks PUT to admin in preview", () => {
    const res = middleware(makeReq("/admin", basic, { method: "PUT", origin: SAME_ORIGIN }));
    expect(res.status).toBe(503);
  });

  it("allows GET to API route in preview", () => {
    const res = middleware(makeReq("/api/booking"));
    expect(res).toBe("next");
  });

  it("allows GET to admin in preview", () => {
    const res = middleware(makeReq("/admin", basic));
    expect(res).toBe("next");
  });

  it("blocks GET to /api/cron/* in preview regardless of method", () => {
    const res = middleware(makeReq("/api/cron/generate", "Bearer cron-secret"));
    expect(res.status).toBe(503);
  });

  it("blocks GET to /api/telegram/setup in preview regardless of method", () => {
    const res = middleware(makeReq("/api/telegram/setup", basic));
    expect(res.status).toBe(503);
  });

  it("blocks GET to /api/telegram/setup-channel in preview regardless of method", () => {
    const res = middleware(makeReq("/api/telegram/setup-channel", bearer));
    expect(res.status).toBe(503);
  });

  it("allows GET to read-only API like /api/health in preview", () => {
    const res = middleware(makeReq("/api/health"));
    expect(res).toBe("next");
  });

  it("preserves public path bypass in preview for GET", () => {
    const res = middleware(makeReq("/api/booking", undefined, { method: "GET" }));
    expect(res).toBe("next");
  });
});
