import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { lookup } from "dns/promises";

import {
  isPrivateIPv4,
  isPrivateIPv6,
  parseObfuscatedIPv4,
  isPrivateIP,
  isAllowedUrl,
  safeFetch,
  getSeoData,
  clearSeoCache,
  _request,
  __setRequestTransport,
  pinnedLookup,
} from "../src/lib/marketing/seo";
import type { LookupCallback } from "../src/lib/marketing/seo";

vi.mock("dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("../src/lib/marketing/metrika", () => ({
  getSearchQueries: vi.fn().mockResolvedValue([]),
  getPageStats: vi.fn().mockResolvedValue([]),
}));

vi.mock("../src/lib/marketing/period", () => ({
  getPeriodInfo: vi.fn().mockReturnValue({
    key: "30d",
    currentStart: "2026-11-13",
    currentEnd: "2026-12-13",
    previousStart: "2026-10-14",
    previousEnd: "2026-11-12",
  }),
  periodDays: vi.fn().mockReturnValue(30),
}));

// ============================================================
// isPrivateIPv4
// ============================================================
describe("isPrivateIPv4", () => {
  it("rejects 10.0.0.0/8", () => {
    expect(isPrivateIPv4("10.0.0.1")).toBe(true);
    expect(isPrivateIPv4("10.255.255.255")).toBe(true);
  });

  it("rejects 127.0.0.0/8 (loopback)", () => {
    expect(isPrivateIPv4("127.0.0.1")).toBe(true);
    expect(isPrivateIPv4("127.255.255.255")).toBe(true);
  });

  it("rejects 169.254.0.0/16 (link-local)", () => {
    expect(isPrivateIPv4("169.254.1.1")).toBe(true);
    expect(isPrivateIPv4("169.254.255.255")).toBe(true);
  });

  it("rejects 172.16.0.0/12", () => {
    expect(isPrivateIPv4("172.16.0.1")).toBe(true);
    expect(isPrivateIPv4("172.31.255.255")).toBe(true);
  });

  it("rejects 192.168.0.0/16", () => {
    expect(isPrivateIPv4("192.168.0.1")).toBe(true);
    expect(isPrivateIPv4("192.168.255.255")).toBe(true);
  });

  it("rejects 0.0.0.0/8", () => {
    expect(isPrivateIPv4("0.1.2.3")).toBe(true);
  });

  it("rejects 100.64.0.0/10 (CGNAT)", () => {
    expect(isPrivateIPv4("100.64.0.1")).toBe(true);
    expect(isPrivateIPv4("100.127.255.255")).toBe(true);
  });

  it("rejects 198.18.0.0/15 (benchmark)", () => {
    expect(isPrivateIPv4("198.18.0.1")).toBe(true);
    expect(isPrivateIPv4("198.19.255.255")).toBe(true);
  });

  it("rejects 240.0.0.0/4 (reserved)", () => {
    expect(isPrivateIPv4("240.0.0.1")).toBe(true);
    expect(isPrivateIPv4("255.255.255.255")).toBe(true);
  });

  it("allows public IPs", () => {
    expect(isPrivateIPv4("93.158.134.3")).toBe(false);  // yandex.ru
    expect(isPrivateIPv4("8.8.8.8")).toBe(false);       // Google DNS
    expect(isPrivateIPv4("1.1.1.1")).toBe(false);       // Cloudflare
  });

  it("handles malformed input gracefully", () => {
    expect(isPrivateIPv4("not-an-ip")).toBe(false);
    expect(isPrivateIPv4("")).toBe(false);
    expect(isPrivateIPv4("300.1.1.1")).toBe(false);     // out of range
  });
});

// ============================================================
// isPrivateIPv6
// ============================================================
describe("isPrivateIPv6", () => {
  it("rejects ::1 (loopback)", () => {
    expect(isPrivateIPv6("::1")).toBe(true);
    expect(isPrivateIPv6("0:0:0:0:0:0:0:1")).toBe(true);
  });

  it("rejects fe80::/10 (link-local)", () => {
    expect(isPrivateIPv6("fe80::1")).toBe(true);
    expect(isPrivateIPv6("fe80::aabb:ccdd:eeff")).toBe(true);
  });

  it("rejects fc00::/7 (unique local)", () => {
    expect(isPrivateIPv6("fc00::1")).toBe(true);
    expect(isPrivateIPv6("fd00::1")).toBe(true);
  });

  it("rejects ff00::/8 (multicast)", () => {
    expect(isPrivateIPv6("ff00::1")).toBe(true);
    expect(isPrivateIPv6("ff02::1")).toBe(true);  // all-nodes
  });

  it("rejects :: (unspecified)", () => {
    expect(isPrivateIPv6("::")).toBe(true);
    expect(isPrivateIPv6("0:0:0:0:0:0:0:0")).toBe(true);
  });

  it("rejects 2001:db8::/32 (documentation)", () => {
    expect(isPrivateIPv6("2001:db8::1")).toBe(true);
  });

  it("allows public IPv6", () => {
    expect(isPrivateIPv6("2001:4860:4860::8888")).toBe(false); // Google DNS
    expect(isPrivateIPv6("2606:4700:4700::1111")).toBe(false); // Cloudflare
  });
});

// ============================================================
// parseObfuscatedIPv4
// ============================================================
describe("parseObfuscatedIPv4", () => {
  it("passes through standard dotted decimal", () => {
    expect(parseObfuscatedIPv4("127.0.0.1")).toBe("127.0.0.1");
    expect(parseObfuscatedIPv4("8.8.8.8")).toBe("8.8.8.8");
  });

  it("parses decimal integer 2130706433 -> 127.0.0.1", () => {
    expect(parseObfuscatedIPv4("2130706433")).toBe("127.0.0.1");
  });

  it("parses hex 0x7f000001 -> 127.0.0.1", () => {
    expect(parseObfuscatedIPv4("0x7f000001")).toBe("127.0.0.1");
  });

  it("parses octal 017700000001 -> 127.0.0.1", () => {
    expect(parseObfuscatedIPv4("017700000001")).toBe("127.0.0.1");
  });

  it("returns null for out-of-range values", () => {
    expect(parseObfuscatedIPv4("9999999999")).toBeNull();
  });

  it("returns null for unparseable strings", () => {
    expect(parseObfuscatedIPv4("")).toBeNull();
    expect(parseObfuscatedIPv4("abc")).toBeNull();
  });
});

// ============================================================
// isPrivateIP
// ============================================================
describe("isPrivateIP", () => {
  it("detects standard private IPv4", () => {
    expect(isPrivateIP("192.168.1.1")).toBe(true);
    expect(isPrivateIP("10.0.0.1")).toBe(true);
    expect(isPrivateIP("8.8.8.8")).toBe(false);
  });

  it("detects loopback", () => {
    expect(isPrivateIP("127.0.0.1")).toBe(true);
  });

  it("detects IPv4-mapped IPv6 loopback", () => {
    expect(isPrivateIP("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIP("::ffff:192.168.1.1")).toBe(true);
    expect(isPrivateIP("::ffff:8.8.8.8")).toBe(false);
  });

  it("detects private IPv6", () => {
    expect(isPrivateIP("::1")).toBe(true);
    expect(isPrivateIP("fe80::1")).toBe(true);
  });

  it("detects obfuscated private IPs", () => {
    // decimal 2130706433 = 127.0.0.1
    expect(isPrivateIP("2130706433")).toBe(true);
    // hex
    expect(isPrivateIP("0x7f000001")).toBe(true);
    // octal
    expect(isPrivateIP("017700000001")).toBe(true);
  });

  it("allows public IPs in all formats", () => {
    expect(isPrivateIP("8.8.8.8")).toBe(false);
    expect(isPrivateIP("::ffff:8.8.8.8")).toBe(false);
    // decimal 134744072 = 8.8.8.8
    expect(isPrivateIP("134744072")).toBe(false);
  });
});

// ============================================================
// isAllowedUrl
// ============================================================
describe("isAllowedUrl", () => {
  it("allows https SITE_URL", () => {
    expect(isAllowedUrl("https://doctorguryanova.ru/page")).toEqual({ allowed: true });
  });

  it("allows http SITE_URL", () => {
    expect(isAllowedUrl("http://doctorguryanova.ru/page")).toEqual({ allowed: true });
  });

  it("allows www subdomain", () => {
    expect(isAllowedUrl("https://www.doctorguryanova.ru/page")).toEqual({ allowed: true });
  });

  it("blocks arbitrary hosts", () => {
    const r = isAllowedUrl("https://evil.com/page");
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("not in allowed list");
  });

  it("blocks non-http protocols", () => {
    const r = isAllowedUrl("ftp://doctorguryanova.ru/file");
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("Only http/https");
  });

  it("blocks file protocol", () => {
    const r = isAllowedUrl("file:///etc/passwd");
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("Only http/https");
  });

  it("blocks non-standard ports", () => {
    const r = isAllowedUrl("https://doctorguryanova.ru:8080/page");
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("Non-standard port");
  });

  it("allows standard port 443 explicitly", () => {
    expect(isAllowedUrl("https://doctorguryanova.ru:443/page")).toEqual({ allowed: true });
  });

  it("blocks credentials in URL", () => {
    const r = isAllowedUrl("https://user:pass@doctorguryanova.ru/page");
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("Credentials");
  });

  it("blocks invalid URLs", () => {
    const r = isAllowedUrl("not a url");
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("Invalid URL");
  });
});

// ============================================================
// safeFetch — mocked fetch tests
// ============================================================
describe("safeFetch (mocked)", () => {
  const originalEnv = process.env.SITE_URL;
  let mockTransport: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.SITE_URL = "https://doctorguryanova.ru";
    // Override DNS to return a public IP
    vi.mocked(lookup).mockResolvedValue(
      [{ address: "93.158.134.3", family: 4 }] as unknown as Awaited<ReturnType<typeof lookup>>,
    );
    // Replace the injectable transport with a mock
    mockTransport = vi.fn();
    __setRequestTransport(mockTransport as unknown as typeof _request);
  });

  afterEach(() => {
    process.env.SITE_URL = originalEnv;
    vi.clearAllMocks();
  });

  function mockTransportResponse(
    status: number,
    body: string,
    headers: Record<string, string> = {},
  ) {
    const responseHeaders = new Headers(headers);
    // Default Content-Type if not provided
    if (!headers["content-type"] && !headers["Content-Type"]) {
      responseHeaders.set("content-type", "text/html; charset=utf-8");
    }
    const encoder = new TextEncoder();
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: responseHeaders,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(body));
          controller.close();
        },
      }),
      text: () => Promise.resolve(body),
    };
  }

  it("returns content for a valid bounded response", async () => {
    const mockBody = "<html><body>OK</body></html>";
    mockTransport.mockResolvedValue(mockTransportResponse(200, mockBody));
    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.text).toBe(mockBody);
  });

  it("blocks private IP via DNS check (mock DNS rejection)", async () => {
    mockTransport.mockResolvedValue(mockTransportResponse(200, "ok"));
    const result = await safeFetch("https://127.0.0.1/");
    // 127.0.0.1 is not in ALLOWED_HOSTS, so isAllowedUrl catches it
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not in allowed list");
  });

  it("blocks non-allowed host", async () => {
    const result = await safeFetch("https://evil.example.com/");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not in allowed list");
    expect(mockTransport).not.toHaveBeenCalled();
  });

  it("returns headers", async () => {
    const mockBody = "<html><body>OK</body></html>";
    mockTransport.mockResolvedValue(
      mockTransportResponse(200, mockBody, {
        "x-custom": "test-value",
        "content-type": "text/html; charset=utf-8",
      }),
    );
    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(true);
    expect(result.headers["x-custom"]).toBe("test-value");
  });

  it("handles HTTP error status", async () => {
    mockTransport.mockResolvedValue(mockTransportResponse(500, "Server Error"));
    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(false);
    expect(result.status).toBe(500);
  });

  it("handles 301 redirect to public target", async () => {
    let callCount = 0;
    mockTransport.mockImplementation((url: string) => {
      callCount++;
      if (callCount === 1) {
        return Promise.resolve(
          mockTransportResponse(301, "", { location: "https://doctorguryanova.ru/other" }),
        );
      }
      return Promise.resolve(mockTransportResponse(200, "<html>redirected</html>"));
    });
    const result = await safeFetch("https://doctorguryanova.ru/start");
    expect(result.ok).toBe(true);
    expect(result.text).toBe("<html>redirected</html>");
    expect(callCount).toBeGreaterThanOrEqual(2);
  });

  it("blocks redirect to external host", async () => {
    mockTransport.mockResolvedValue(
      mockTransportResponse(302, "", { location: "https://evil.com/phish" }),
    );
    const result = await safeFetch("https://doctorguryanova.ru/start");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Redirect blocked");
  });

  it("blocks redirect to non-standard port", async () => {
    mockTransport.mockResolvedValue(
      mockTransportResponse(302, "", { location: "https://doctorguryanova.ru:9999/page" }),
    );
    const result = await safeFetch("https://doctorguryanova.ru/start");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Redirect blocked");
  });

  it("enforces max redirect limit", async () => {
    let callCount = 0;
    mockTransport.mockImplementation(() => {
      callCount++;
      return Promise.resolve(
        mockTransportResponse(301, "", { location: "https://doctorguryanova.ru/loop" }),
      );
    });

    const result = await safeFetch("https://doctorguryanova.ru/start");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Too many redirects");
    // 1 initial + 5 redirects = 6 calls, then we stop
    expect(callCount).toBeGreaterThanOrEqual(6);
  });

  it("blocks oversized Content-Length", async () => {
    mockTransport.mockResolvedValue(
      mockTransportResponse(200, "small body", { "content-length": "99999999" }),
    );
    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Content-Length");
  });

  it("blocks oversized body via streaming", async () => {
    // Create a body larger than MAX_BODY_BYTES (5 MB)
    const bigBody = "x".repeat(6 * 1024 * 1024); // ~6 MB
    mockTransport.mockResolvedValue(
      mockTransportResponse(200, bigBody),
    );
    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("exceeded");
  });

  it("blocks disallowed content-type", async () => {
    mockTransport.mockResolvedValue(
      mockTransportResponse(200, "binary data", { "content-type": "application/octet-stream" }),
    );
    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Blocked content-type");
  });

  it("allows plain text responses", async () => {
    mockTransport.mockResolvedValue(
      mockTransportResponse(200, "plain text", { "content-type": "text/plain" }),
    );
    const result = await safeFetch("https://doctorguryanova.ru/data");
    expect(result.ok).toBe(true);
    expect(result.text).toBe("plain text");
  });

  it("blocks private DNS results before fetch", async () => {
    // Override DNS mock for this test to return private IP
    vi.mocked(lookup).mockResolvedValue(
      [{ address: "127.0.0.1", family: 4 }] as unknown as Awaited<ReturnType<typeof lookup>>,
    );
    const result = await safeFetch("https://doctorguryanova.ru/");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("private/reserved");
    expect(mockTransport).not.toHaveBeenCalled();
  });

  it("prevents DNS rebinding: lookup called once, pinned IP used for connection", async () => {
    // DNS resolves to public IP exactly once
    vi.mocked(lookup).mockResolvedValueOnce(
      [{ address: "93.158.134.3", family: 4 }] as unknown as Awaited<ReturnType<typeof lookup>>,
    ).mockResolvedValue(
      [{ address: "127.0.0.1", family: 4 }] as unknown as Awaited<ReturnType<typeof lookup>>,
    );
    let capturedLookup: LookupCallback | undefined;
    mockTransport.mockImplementation(async (_url: string, opts: any) => {
      capturedLookup = opts.lookup as LookupCallback;
      return mockTransportResponse(200, "ok");
    });

    const result = await safeFetch("https://doctorguryanova.ru/page");

    expect(result.ok).toBe(true);
    // DNS lookup called exactly once (by resolveAndCheckHost)
    expect(lookup).toHaveBeenCalledTimes(1);
    // Transport received the pinned lookup callback
    expect(capturedLookup).toBeDefined();

    // The pinned lookup returns the checked public IP — no new DNS query
    capturedLookup!("any-host", { family: 4 }, (err, addr, family) => {
      expect(err).toBeNull();
      expect(addr).toBe("93.158.134.3");
      expect(family).toBe(4);
    });

    // DNS was never called again despite the lookup callback being invoked
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("aborts a response body that never finishes reading", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull: () => new Promise<void>(() => {}),
    });
    mockTransport.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/html" }),
      body,
      text: () => Promise.resolve(""),
    });
    const result = await safeFetch("https://doctorguryanova.ru/page", 10);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("Timeout");
  });

  it("handles timeout (AbortError)", async () => {
    mockTransport.mockImplementation(
      () =>
        new Promise((_, reject) => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        }),
    );
    const result = await safeFetch("https://doctorguryanova.ru/page", 1);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Timeout");
  });

  it("handles fetch network error", async () => {
    mockTransport.mockRejectedValue(new Error("ECONNREFUSED"));
    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(false);
    expect(result.error).toBeDefined();
  });

  it("handles chunked transfer encoding (no Content-Length) within limit", async () => {
    const chunkedBody = "<html><body>chunked ok</body></html>";
    mockTransport.mockResolvedValue(
      mockTransportResponse(200, chunkedBody, { "content-type": "text/html" }),
    );
    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(true);
    expect(result.text).toBe(chunkedBody);
  });
});

// ============================================================
// pinnedLookup — regression tests for Node.js v22+ all:true
// ============================================================
describe("pinnedLookup", () => {
  // Node.js v22+ passes { all: true } — expects callback(null, [{ address, family }])
  it("handles opts.all === true (Node.js v22+ format)", () => {
    const cb = pinnedLookup("93.158.134.3", 4);
    cb("any-host", { all: true, family: 4, hints: 0 }, (err, addresses, family) => {
      expect(err).toBeNull();
      expect(Array.isArray(addresses)).toBe(true);
      expect(addresses).toHaveLength(1);
      expect(addresses[0]).toEqual({ address: "93.158.134.3", family: 4 });
      expect(family).toBeUndefined();
    });
  });

  it("handles opts.all === true with IPv6", () => {
    const cb = pinnedLookup("2a00:1450:4010:80a::200e", 6);
    cb("any-host", { all: true, family: 6, hints: 0 }, (err, addresses, family) => {
      expect(err).toBeNull();
      expect(Array.isArray(addresses)).toBe(true);
      expect(addresses).toHaveLength(1);
      expect(addresses[0]).toEqual({ address: "2a00:1450:4010:80a::200e", family: 6 });
      expect(family).toBeUndefined();
    });
  });

  // Older Node.js or fallback path — expects callback(null, address, family)
  it("handles opts.all === false (legacy format)", () => {
    const cb = pinnedLookup("93.158.134.3", 4);
    cb("any-host", { all: false, family: 4, hints: 0 }, (err, address, family) => {
      expect(err).toBeNull();
      expect(address).toBe("93.158.134.3");
      expect(family).toBe(4);
    });
  });

  it("handles opts without all property (legacy format)", () => {
    const cb = pinnedLookup("93.158.134.3", 4);
    cb("any-host", { family: 4, hints: 0 }, (err, address, family) => {
      expect(err).toBeNull();
      expect(address).toBe("93.158.134.3");
      expect(family).toBe(4);
    });
  });

  it("handles opts with all: undefined (legacy format)", () => {
    const cb = pinnedLookup("93.158.134.3", 4);
    cb("any-host", { family: 4, hints: 0, all: undefined }, (err, address, family) => {
      expect(err).toBeNull();
      expect(address).toBe("93.158.134.3");
      expect(family).toBe(4);
    });
  });

  it("preserves the pinned IP and family through the mock transport", async () => {
    const { lookup } = await import("dns/promises");

    // Reset DNS mock to return a known IP
    vi.mocked(lookup).mockResolvedValue(
      [{ address: "93.158.134.3", family: 4 }] as unknown as Awaited<ReturnType<typeof lookup>>,
    );

    let capturedOpts: any;
    const mockTransport = vi.fn().mockImplementation(async (_url: string, opts: any) => {
      capturedOpts = opts;
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/html" }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("ok"));
            controller.close();
          },
        }),
        text: () => Promise.resolve("ok"),
      };
    });
    __setRequestTransport(mockTransport as unknown as typeof _request);

    const result = await safeFetch("https://doctorguryanova.ru/page");
    expect(result.ok).toBe(true);

    // The transport received a lookup function
    expect(capturedOpts).toBeDefined();
    expect(typeof capturedOpts.lookup).toBe("function");

    // Simulate what Node.js v22 does: call lookup with { all: true }
    const lookupResult = await new Promise<{ address?: string; family?: number; addresses?: Array<{ address: string; family: number }> }>((resolve) => {
      capturedOpts.lookup("doctorguryanova.ru", { all: true, family: 4, hints: 32 }, (err: any, ...args: any[]) => {
        if (err) {
          resolve({});
        } else if (args.length === 1 && Array.isArray(args[0])) {
          resolve({ addresses: args[0] });
        } else {
          resolve({ address: args[0] as string, family: args[1] as number });
        }
      });
    });

    // With all:true, should get array format
    if (lookupResult.addresses) {
      expect(lookupResult.addresses).toHaveLength(1);
      expect(lookupResult.addresses[0].address).toBe("93.158.134.3");
      expect(lookupResult.addresses[0].family).toBe(4);
    } else {
      // Fallback for non-all format
      expect(lookupResult.address).toBe("93.158.134.3");
      expect(lookupResult.family).toBe(4);
    }

    // DNS was never called again (only by resolveAndCheckHost)
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});

// ============================================================
// getSeoData — network failure tests
// ============================================================
describe("getSeoData — network errors", () => {
  const originalEnv = process.env.SITE_URL;
  let mockTransport: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.SITE_URL = "https://doctorguryanova.ru";
    vi.mocked(lookup).mockResolvedValue(
      [{ address: "93.158.134.3", family: 4 }] as unknown as Awaited<ReturnType<typeof lookup>>,
    );
    mockTransport = vi.fn();
    __setRequestTransport(mockTransport as unknown as typeof _request);
    clearSeoCache();
  });

  afterEach(() => {
    process.env.SITE_URL = originalEnv;
    vi.clearAllMocks();
  });

  function mockTransportResponse(
    status: number,
    body: string,
    headers: Record<string, string> = {},
  ) {
    const responseHeaders = new Headers(headers);
    if (!headers["content-type"] && !headers["Content-Type"]) {
      responseHeaders.set("content-type", "text/html; charset=utf-8");
    }
    const encoder = new TextEncoder();
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: responseHeaders,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(body));
          controller.close();
        },
      }),
      text: () => Promise.resolve(body),
    };
  }

  it("reports error when all network requests fail", async () => {
    mockTransport.mockRejectedValue(new Error("ECONNREFUSED"));
    const result = await getSeoData("30d");
    const seoSource = result.sources.find((s) => s.id === "seo-crawl");
    expect(seoSource).toBeDefined();
    expect(seoSource!.status).toBe("error");
    expect(seoSource!.message).toMatch(/(сетев|robots|sitemap)/i);
  });

  it("reports error when sitemap succeeds but all pages fail", async () => {
    const sitemapXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '<url><loc>https://doctorguryanova.ru/</loc></url>',
      '<url><loc>https://doctorguryanova.ru/blog</loc></url>',
      '</urlset>',
    ].join("\n");

    mockTransport.mockImplementation(async (url: string) => {
      if (url.includes("robots.txt")) {
        return mockTransportResponse(200, "Sitemap: https://doctorguryanova.ru/sitemap.xml\n");
      }
      if (url.includes("sitemap.xml")) {
        return mockTransportResponse(200, sitemapXml, { "content-type": "text/xml" });
      }
      throw new Error("ECONNREFUSED");
    });

    const result = await getSeoData("30d");
    const seoSource = result.sources.find((s) => s.id === "seo-crawl");
    expect(seoSource).toBeDefined();
    expect(seoSource!.status).toBe("error");
    expect(seoSource!.message).toContain("Не удалось загрузить ни одной страницы");
  });

  it("reports partial when some pages fail and some succeed", async () => {
    const sitemapXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '<url><loc>https://doctorguryanova.ru/</loc></url>',
      '<url><loc>https://doctorguryanova.ru/blog</loc></url>',
      '</urlset>',
    ].join("\n");

    let callCount = 0;
    mockTransport.mockImplementation(async (url: string) => {
      if (url.includes("robots.txt")) {
        return mockTransportResponse(200, "Sitemap: https://doctorguryanova.ru/sitemap.xml\n");
      }
      if (url.includes("sitemap.xml")) {
        return mockTransportResponse(200, sitemapXml, { "content-type": "text/xml" });
      }
      callCount++;
      if (callCount === 1) {
        return mockTransportResponse(200, "<html><body>OK</body></html>");
      }
      throw new Error("ECONNREFUSED");
    });

    const result = await getSeoData("30d");
    const seoSource = result.sources.find((s) => s.id === "seo-crawl");
    expect(seoSource).toBeDefined();
    expect(seoSource!.status).toBe("partial");
    expect(seoSource!.message).toContain("1 из");
  });
});
