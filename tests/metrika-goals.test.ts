import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendMetrikaGoal, sendMetrikaGoalOnce } from "../src/lib/metrika-goals";

const storage = new Map<string, string>();
const sessionStorageMock = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, value); },
};
const localStorageMock = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, value); },
};

describe("Metrika goals", () => {
  beforeEach(() => {
    storage.clear();
    process.env.NEXT_PUBLIC_YANDEX_METRIKA_ID = "123456";
    Object.defineProperty(globalThis, "localStorage", { value: localStorageMock, configurable: true });
    Object.defineProperty(globalThis, "window", {
      value: { ym: vi.fn(), sessionStorage: sessionStorageMock },
      configurable: true,
    });
  });

  it("does not send a goal without analytics consent", () => {
    expect(sendMetrikaGoal("payment_succeeded")).toBe(false);
    expect((window as any).ym).not.toHaveBeenCalled();
  });

  it("deduplicates a confirmed payment across page reloads in the same session", () => {
    storage.set("cookieConsent", "true");
    expect(sendMetrikaGoalOnce("payment_succeeded", "NM-booking")).toBe(true);
    expect(sendMetrikaGoalOnce("payment_succeeded", "NM-booking")).toBe(false);
    expect((window as any).ym).toHaveBeenCalledTimes(1);
    expect((window as any).ym).toHaveBeenCalledWith(123456, "reachGoal", "payment_succeeded");
  });

  it("does not mark an event as sent while Metrika is unavailable", () => {
    storage.set("cookieConsent", "true");
    (window as any).ym = undefined;
    expect(sendMetrikaGoalOnce("payment_succeeded", "NM-booking")).toBe(false);
    (window as any).ym = vi.fn();
    expect(sendMetrikaGoalOnce("payment_succeeded", "NM-booking")).toBe(true);
    expect((window as any).ym).toHaveBeenCalledTimes(1);
  });
});
