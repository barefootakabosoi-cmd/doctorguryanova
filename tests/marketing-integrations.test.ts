import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock cache so memo runs the factory every time
vi.mock("@/lib/marketing/cache", () => ({
  memo: (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
}));

import { getIntegrationsData } from "../src/lib/marketing/integrations";
import type { IntegrationState } from "../src/lib/marketing/types";

function withEnv(vars: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    process.env[k] = v;
  }
  return fn().finally(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

function lookup(integrations: IntegrationState[], id: string): IntegrationState {
  return integrations.find((i) => i.id === id)!;
}

describe("getIntegrationsData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns not-configured for all when no env vars are set", async () => {
    await withEnv({}, async () => {
      const data = await getIntegrationsData();
      const ints = data.integrations;

      for (const int of ints) {
        expect(int.status).toBe("not-configured");
      }
    });
  });

  it("returns partial (not ok) for metrika when only env vars are set", async () => {
    await withEnv({
      YANDEX_METRIKA_TOKEN: "test-token",
      YANDEX_METRIKA_COUNTER_ID: "12345",
    }, async () => {
      const data = await getIntegrationsData();
      const metrika = lookup(data.integrations, "yandex-metrika");

      expect(metrika.status).toBe("partial");
      expect(metrika.message).toBe("credentials заданы; доступ проверяется при фактическом запросе");
      expect(metrika.status).not.toBe("ok");
    });
  });

  it("returns partial (not ok) for direct when only env vars are set", async () => {
    await withEnv({
      YANDEX_DIRECT_TOKEN: "test-token",
    }, async () => {
      const data = await getIntegrationsData();
      const direct = lookup(data.integrations, "yandex-direct");

      expect(direct.status).toBe("partial");
      expect(direct.message).toBe("credentials заданы; доступ проверяется при фактическом запросе");
      expect(direct.status).not.toBe("ok");
    });
  });

  it("returns partial (not ok) for redis when both KV env vars are set", async () => {
    await withEnv({
      KV_REST_API_URL: "https://test.upstash.io",
      KV_REST_API_TOKEN: "test-token",
    }, async () => {
      const data = await getIntegrationsData();
      const redis = lookup(data.integrations, "redis");

      expect(redis.status).toBe("partial");
      expect(redis.message).toBe("credentials заданы; доступ проверяется при фактическом запросе");
      expect(redis.status).not.toBe("ok");
    });
  });

  it("returns not-configured for redis when only URL is set (missing token)", async () => {
    await withEnv({
      KV_REST_API_URL: "https://test.upstash.io",
    }, async () => {
      const data = await getIntegrationsData();
      const redis = lookup(data.integrations, "redis");

      expect(redis.status).toBe("not-configured");
      expect(redis.message).toContain("не заданы");
    });
  });

  it("returns not-configured for redis when only token is set (missing URL)", async () => {
    await withEnv({
      KV_REST_API_TOKEN: "test-token",
    }, async () => {
      const data = await getIntegrationsData();
      const redis = lookup(data.integrations, "redis");

      expect(redis.status).toBe("not-configured");
    });
  });

  it("returns partial (not ok) for SMTP when all env vars are set", async () => {
    await withEnv({
      SMTP_HOST: "smtp.example.com",
      SMTP_USER: "user",
      SMTP_PASS: "pass",
    }, async () => {
      const data = await getIntegrationsData();
      const email = lookup(data.integrations, "email");

      expect(email.status).toBe("partial");
      expect(email.message).toBe("credentials заданы; доступ проверяется при фактическом запросе");
      expect(email.status).not.toBe("ok");
    });
  });

  it("returns not-configured for SMTP when missing SMTP_PASS", async () => {
    await withEnv({
      SMTP_HOST: "smtp.example.com",
      SMTP_USER: "user",
    }, async () => {
      const data = await getIntegrationsData();
      const email = lookup(data.integrations, "email");

      expect(email.status).toBe("not-configured");
      expect(email.message).toContain("SMTP_PASS");
    });
  });

  it("GSC and Yandex Webmaster are always not-configured", async () => {
    await withEnv({}, async () => {
      const data = await getIntegrationsData();

      const gsc = lookup(data.integrations, "google-search-console");
      expect(gsc.status).toBe("not-configured");
      expect(gsc.message).toContain("не подключён");
      expect(gsc.capabilities).toEqual([]);

      const wm = lookup(data.integrations, "yandex-webmaster");
      expect(wm.status).toBe("not-configured");
      expect(wm.message).toContain("не подключён");
      expect(wm.capabilities).toEqual([]);
    });
  });

  it("no integration has status 'ok' when only env vars are set (no real API call)", async () => {
    await withEnv({
      YANDEX_METRIKA_TOKEN: "t",
      YANDEX_METRIKA_COUNTER_ID: "1",
      YANDEX_DIRECT_TOKEN: "t",
      KV_REST_API_URL: "https://test.upstash.io",
      KV_REST_API_TOKEN: "t",
      SMTP_HOST: "smtp.example.com",
      SMTP_USER: "u",
      SMTP_PASS: "p",
    }, async () => {
      const data = await getIntegrationsData();

      for (const int of data.integrations) {
        expect(int.status).not.toBe("ok");
      }
    });
  });

  it("returns the correct number of integrations", async () => {
    await withEnv({}, async () => {
      const data = await getIntegrationsData();
      // 6 integrations: metrika, direct, redis, GSC, webmaster, email
      expect(data.integrations).toHaveLength(6);
    });
  });

  it("partial integrations have capabilities listed", async () => {
    await withEnv({
      YANDEX_METRIKA_TOKEN: "t",
      YANDEX_METRIKA_COUNTER_ID: "1",
    }, async () => {
      const data = await getIntegrationsData();
      const metrika = lookup(data.integrations, "yandex-metrika");

      expect(metrika.capabilities.length).toBeGreaterThan(0);
      expect(metrika.capabilities).toContain("visits");
    });
  });

  it("not-configured integrations have empty capabilities", async () => {
    await withEnv({}, async () => {
      const data = await getIntegrationsData();

      for (const int of data.integrations) {
        if (int.status === "not-configured") {
          expect(int.capabilities).toEqual([]);
        }
      }
    });
  });
});
