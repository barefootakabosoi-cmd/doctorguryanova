import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  extractAttribution,
  sanitizeValue,
  saveAttribution,
  loadAttribution,
  clearAttribution,
  buildAttributionPayload,
  captureAttributionFromCurrentPage,
} from "../src/lib/attribution";

// Мок sessionStorage
const mockStorage = new Map<string, string>();
const mockSessionStorage = {
  getItem: vi.fn((key: string) => mockStorage.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => { mockStorage.set(key, value); }),
  removeItem: vi.fn((key: string) => { mockStorage.delete(key); }),
  clear: vi.fn(() => mockStorage.clear()),
  get length() { return mockStorage.size; },
  key: vi.fn((_index: number) => ""),
};

beforeEach(() => {
  mockStorage.clear();
  vi.restoreAllMocks();
  // vitest не имеет window по умолчанию, но код его проверяет
  if (typeof globalThis.window === "undefined") {
    Object.defineProperty(globalThis, "window", { value: globalThis, writable: true });
  }
  Object.defineProperty(globalThis, "sessionStorage", {
    value: mockSessionStorage,
    writable: true,
  });
});

describe("sanitizeValue", () => {
  it("ограничивает длину до 200 символов", () => {
    const long = "a".repeat(500);
    expect(sanitizeValue(long).length).toBe(200);
  });

  it("удаляет небезопасные символы", () => {
    const dirty = "hello<script>alert(1)</script>world";
    expect(sanitizeValue(dirty)).toBe("helloscriptalert1/scriptworld");
  });

  it("пропускает безопасные символы", () => {
    const safe = "abc-123_.%~/@ итест";
    expect(sanitizeValue(safe)).toBe(safe);
  });

  it("возвращает пустую строку для пустого ввода", () => {
    expect(sanitizeValue("")).toBe("");
  });
});

describe("extractAttribution", () => {
  it("извлекает все разрешённые UTM-параметры из URL", () => {
    const url =
      "https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=summer&utm_content=banner1&utm_term=doctor&yclid=123456";
    const result = extractAttribution(url);
    expect(result).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "summer",
      utm_content: "banner1",
      utm_term: "doctor",
      yclid: "123456",
    });
  });

  it("извлекает только часть параметров, если остальных нет", () => {
    const url = "https://example.com/?utm_source=yandex&utm_medium=organic";
    const result = extractAttribution(url);
    expect(result).toEqual({
      utm_source: "yandex",
      utm_medium: "organic",
    });
    expect(result.utm_campaign).toBeUndefined();
  });

  it("возвращает пустой объект для URL без UTM", () => {
    const url = "https://example.com/?foo=bar&baz=qux";
    const result = extractAttribution(url);
    expect(result).toEqual({});
  });

  it("санитизирует значения при извлечении", () => {
    const url = "https://example.com/?utm_source=goo<gle>!@#";
    const result = extractAttribution(url);
    // @ считается безопасным; удаляются только <, >, !
    expect(result.utm_source).toBe("google@");
  });

  it("игнорирует пустые параметры", () => {
    const url = "https://example.com/?utm_source=&utm_medium=  ";
    const result = extractAttribution(url);
    expect(result).toEqual({});
  });

  it("обрабатывает некорректный URL без ошибки", () => {
    const result = extractAttribution("");
    expect(result).toEqual({});
  });

  it("не извлекает неразрешённые параметры", () => {
    const url = "https://example.com/?utm_source=google&utm_term=test&fbclid=123&gclid=456";
    const result = extractAttribution(url);
    expect(result.utm_source).toBe("google");
    expect(result.utm_term).toBe("test");
    expect((result as any).fbclid).toBeUndefined();
    expect((result as any).gclid).toBeUndefined();
  });
});

describe("saveAttribution / loadAttribution", () => {
  it("сохраняет и загружает атрибуцию", () => {
    saveAttribution({ utm_source: "google", utm_medium: "cpc" });
    const loaded = loadAttribution();
    expect(loaded).toEqual({ utm_source: "google", utm_medium: "cpc" });
  });

  it("мержит с существующей атрибуцией", () => {
    saveAttribution({ utm_source: "yandex" });
    saveAttribution({ utm_medium: "organic" });
    const loaded = loadAttribution();
    expect(loaded).toEqual({ utm_source: "yandex", utm_medium: "organic" });
  });

  it("не хранит неразрешённые ключи", () => {
    saveAttribution({ utm_source: "google", fbclid: "123" } as any);
    const loaded = loadAttribution();
    expect(loaded).toEqual({ utm_source: "google" });
    expect((loaded as any).fbclid).toBeUndefined();
  });

  it("возвращает пустой объект при отсутствии данных", () => {
    expect(loadAttribution()).toEqual({});
  });
});

describe("clearAttribution", () => {
  it("очищает сохранённую атрибуцию", () => {
    saveAttribution({ utm_source: "google" });
    clearAttribution();
    expect(loadAttribution()).toEqual({});
  });
});

describe("buildAttributionPayload", () => {
  it("возвращает объект для включения в payload записи", () => {
    saveAttribution({ utm_source: "yandex", utm_campaign: "summer" });
    expect(buildAttributionPayload()).toEqual({
      utm_source: "yandex",
      utm_campaign: "summer",
    });
  });

  it("возвращает пустой объект, если нет атрибуции", () => {
    expect(buildAttributionPayload()).toEqual({});
  });
});

describe("captureAttributionFromCurrentPage", () => {
  it("сохраняет UTM из текущего URL", () => {
    // Подменяем window.location
    const originalLocation = globalThis.location;
    const mockLocation = new URL("https://example.com/?utm_source=facebook&utm_medium=social") as any;
    Object.defineProperty(globalThis, "location", {
      value: mockLocation,
      writable: true,
    });

    captureAttributionFromCurrentPage();
    expect(loadAttribution()).toEqual({
      utm_source: "facebook",
      utm_medium: "social",
      landingPage: "/",
    });

    Object.defineProperty(globalThis, "location", {
      value: originalLocation,
      writable: true,
    });
  });

  it("сохраняет только landing page при отсутствии UTM в URL", () => {
    const originalLocation = globalThis.location;
    const mockLocation = new URL("https://example.com/") as any;
    Object.defineProperty(globalThis, "location", {
      value: mockLocation,
      writable: true,
    });

    captureAttributionFromCurrentPage();
    expect(loadAttribution()).toEqual({ landingPage: "/" });

    Object.defineProperty(globalThis, "location", {
      value: originalLocation,
      writable: true,
    });
  });

  it("сохраняет первую посадочную страницу при дальнейшей навигации", () => {
    const originalLocation = globalThis.location;
    const setLocation = (url: string) => {
      Object.defineProperty(globalThis, "location", {
        value: new URL(url),
        writable: true,
      });
    };

    setLocation("https://example.com/nevrologiya?utm_source=yandex");
    captureAttributionFromCurrentPage();
    setLocation("https://example.com/uslugi");
    captureAttributionFromCurrentPage();

    expect(loadAttribution()).toEqual({
      utm_source: "yandex",
      landingPage: "/nevrologiya",
    });

    Object.defineProperty(globalThis, "location", {
      value: originalLocation,
      writable: true,
    });
  });
});
