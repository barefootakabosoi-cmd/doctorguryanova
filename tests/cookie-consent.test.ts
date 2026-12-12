import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, value: string) => { store[key] = value; }),
    clear: vi.fn(() => { store = {}; }),
    removeItem: vi.fn((key: string) => { delete store[key]; }),
  };
})();

Object.defineProperty(globalThis, "localStorage", { value: localStorageMock });
Object.defineProperty(globalThis, "window", {
  value: { dispatchEvent: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() },
  writable: true,
});

import { getCookieConsent, setCookieConsent, onConsent } from "../src/lib/cookie-consent";

describe("cookie-consent", () => {
  beforeEach(() => {
    localStorageMock.clear();
    vi.clearAllMocks();
  });

  it("getCookieConsent returns false when not set", () => {
    expect(getCookieConsent()).toBe(false);
  });

  it("getCookieConsent returns false for non-true values", () => {
    localStorageMock.setItem("cookieConsent", "no");
    expect(getCookieConsent()).toBe(false);
  });

  it("getCookieConsent returns true after setCookieConsent", () => {
    setCookieConsent();
    expect(getCookieConsent()).toBe(true);
  });

  it("setCookieConsent stores true and dispatches event", () => {
    setCookieConsent();
    expect(localStorageMock.setItem).toHaveBeenCalledWith("cookieConsent", "true");
    expect(window.dispatchEvent).toHaveBeenCalled();
  });

  it("getCookieConsent returns false on server (no window)", () => {
    const origWindow = (globalThis as any).window;
    (globalThis as any).window = undefined;
    expect(getCookieConsent()).toBe(false);
    (globalThis as any).window = origWindow;
  });

  it("onConsent registers and unregisters listener", () => {
    const cb = vi.fn();
    const unsub = onConsent(cb);
    expect(window.addEventListener).toHaveBeenCalledWith("cookie-consent-accepted", cb);
    unsub();
    expect(window.removeEventListener).toHaveBeenCalledWith("cookie-consent-accepted", cb);
  });
});
