import { describe, it, expect } from "vitest";
import { memo, invalidateCache } from "../src/lib/marketing/cache";

describe("memo cache", () => {
  it("caches and returns same value", async () => {
    let calls = 0;
    const fn = async () => {
      calls++;
      return { value: 42 };
    };

    const r1 = await memo("test1", 1000, fn);
    const r2 = await memo("test1", 1000, fn);

    expect(calls).toBe(1);
    expect(r1).toEqual({ value: 42 });
    expect(r2).toEqual({ value: 42 });
  });

  it("evicts after TTL", async () => {
    let calls = 0;
    const fn = async () => {
      calls++;
      return { value: calls };
    };

    const r1 = await memo("test2", 1, fn); // 1ms TTL
    await new Promise((r) => setTimeout(r, 5));
    const r2 = await memo("test2", 1, fn);

    expect(calls).toBe(2);
    expect(r1.value).toBe(1);
    expect(r2.value).toBe(2);
  });

  it("invalidates all cache", async () => {
    let calls = 0;
    const fn = async () => {
      calls++;
      return { value: calls };
    };

    await memo("test3a", 5000, fn);
    await memo("test3b", 5000, fn);
    expect(calls).toBe(2);

    invalidateCache();
    await memo("test3a", 5000, fn);
    await memo("test3b", 5000, fn);
    expect(calls).toBe(4);
  });

  it("invalidates by prefix", async () => {
    let calls = 0;
    const fn = async () => {
      calls++;
      return { value: calls };
    };

    await memo("prefix:a", 5000, fn);
    await memo("other:b", 5000, fn);
    expect(calls).toBe(2);

    invalidateCache("prefix:");
    await memo("prefix:a", 5000, fn);
    await memo("other:b", 5000, fn);
    expect(calls).toBe(3); // only prefix:a should be re-fetched
  });
});
