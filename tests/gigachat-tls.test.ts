import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";

import { buildRequestOptions } from "../src/lib/gigachat";

describe("buildRequestOptions", () => {
  const ORIG_ENV = process.env;

  beforeEach(() => {
    process.env = { ...ORIG_ENV };
    delete process.env.GIGACHAT_CA_CERT;
  });

  afterEach(() => {
    process.env = ORIG_ENV;
  });

  it("returns options unchanged when GIGACHAT_CA_CERT is not set", () => {
    const base = { hostname: "example.com", method: "GET" };
    const opts = buildRequestOptions(base);
    expect(opts).toBe(base);
    expect(opts.ca).toBeUndefined();
  });

  it("adds ca when GIGACHAT_CA_CERT is set", () => {
    process.env.GIGACHAT_CA_CERT = "-----BEGIN CERTIFICATE-----\nFAKECA\n-----END CERTIFICATE-----";
    const opts = buildRequestOptions({ hostname: "example.com" });
    expect(opts.ca).toBe(
      "-----BEGIN CERTIFICATE-----\nFAKECA\n-----END CERTIFICATE-----"
    );
  });

  it("never sets rejectUnauthorized (defaults to true)", () => {
    const opts = buildRequestOptions({ hostname: "example.com" });
    expect((opts as any).rejectUnauthorized).toBeUndefined();

    process.env.GIGACHAT_CA_CERT = "fake";
    const opts2 = buildRequestOptions({ hostname: "example.com" });
    expect((opts2 as any).rejectUnauthorized).toBeUndefined();
  });

  it("preserves all other options when adding ca", () => {
    process.env.GIGACHAT_CA_CERT = "cafile";
    const opts = buildRequestOptions({
      hostname: "ngw.devices.sberbank.ru",
      port: 9443,
      path: "/api/v2/oauth",
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    expect(opts.hostname).toBe("ngw.devices.sberbank.ru");
    expect(opts.port).toBe(9443);
    expect(opts.path).toBe("/api/v2/oauth");
    expect(opts.method).toBe("POST");
    expect(opts.headers).toEqual({
      "Content-Type": "application/x-www-form-urlencoded",
    });
    expect(opts.ca).toBe("cafile");
  });
});


describe("TLS source integrity", () => {
  it("source file contains no disable-TLS patterns", () => {
    const sourcePath = path.resolve(__dirname, "../src/lib/gigachat.ts");
    const source = fs.readFileSync(sourcePath, "utf-8");
    expect(source).not.toContain("rejectUnauthorized");
    expect(source).not.toContain("NODE_TLS_REJECT_UNAUTHORIZED");
  });
});

const mockHttpsRequest = vi.fn();

vi.mock("https", () => ({
  default: {
    request: (...args: any[]) => {
      mockHttpsRequest(...args);
      const mockRes = {
        on: vi.fn((event: string, cb: Function) => {
          if (event === "data") cb(JSON.stringify({ access_token: "mock" }));
          if (event === "end") cb();
          return mockRes;
        }),
        statusCode: 200,
      };
      const mockReq = {
        on: vi.fn((event: string, cb: Function) => {
          if (event === "response") setImmediate(() => cb(mockRes));
          return mockReq;
        }),
        write: vi.fn(),
        end: vi.fn(),
      };
      return mockReq;
    },
  },
}));

vi.mock("crypto", () => ({
  default: { randomUUID: () => "00000000-0000-0000-0000-000000000000" },
  randomUUID: () => "00000000-0000-0000-0000-000000000000",
}));

import { chatCompletion } from "../src/lib/gigachat";

describe("chatCompletion credential validation", () => {
  const ORIG_ENV = process.env;

  beforeEach(() => {
    process.env = { ...ORIG_ENV };
    delete process.env.GIGACHAT_CLIENT_ID;
    delete process.env.GIGACHAT_CLIENT_SECRET;
    mockHttpsRequest.mockClear();
  });

  afterEach(() => {
    process.env = ORIG_ENV;
  });

  it("throws when GIGACHAT_CLIENT_ID is missing", async () => {
    process.env.GIGACHAT_CLIENT_SECRET = "dGVzdA==";
    await expect(
      chatCompletion({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toThrow(/GIGACHAT_CLIENT_ID/i);
    expect(mockHttpsRequest).not.toHaveBeenCalled();
  });

  it("throws when GIGACHAT_CLIENT_SECRET is missing", async () => {
    process.env.GIGACHAT_CLIENT_ID = "test-id";
    await expect(
      chatCompletion({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toThrow(/GIGACHAT_CLIENT_SECRET/i);
    expect(mockHttpsRequest).not.toHaveBeenCalled();
  });
});
