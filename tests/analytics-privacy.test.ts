import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("analytics privacy", () => {
  it("does not record form sessions with Yandex Webvisor", () => {
    const source = readFileSync("src/components/YandexMetrika.tsx", "utf8");
    expect(source).toContain("webvisor: false");
    expect(source).not.toContain("webvisor: true");
  });
});
