import { describe, expect, it } from "vitest";
import { safeFetch } from "../src/lib/marketing/seo";

const networkTest = process.env.NETWORK_TEST === "1" ? it : it.skip;

describe("safeFetch real network", () => {
  networkTest("loads a public service page with real DNS and TLS", async () => {
    const result = await safeFetch("https://doctorguryanova.ru/nevrologiya", 15_000);
    expect(result.error).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.text).toContain("Онлайн-консультация невролога");
    expect(result.headers["content-type"]).toContain("text/html");
  }, 20_000);
});
