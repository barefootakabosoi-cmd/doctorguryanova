/**
 * UTM-атрибуция: безопасное извлечение, хранение и форматирование UTM-меток.
 *
 * Сохраняет только разрешённые параметры, ограничивает длину/символы,
 * не хранит персональные или медицинские данные.
 */

const ALLOWED_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "yclid",
] as const;

type AttributionKey = (typeof ALLOWED_KEYS)[number];

export type AttributionMap = Partial<Record<AttributionKey | "landingPage", string>>;

const STORAGE_KEY = "_attribution";
const MAX_VALUE_LENGTH = 200;
// Разрешены: буквы, цифры, дефис, подчёркивание, точка, тильда, процент, косая, @, пробел
const SAFE_CHARS = /[^a-zA-Zа-яА-Я0-9\-_.%~\/@ ]/g;

/**
 * Извлекает разрешённые UTM-параметры и yclid из URL-строки.
 * Чистая функция, без сайд-эффектов.
 */
export function extractAttribution(url: string): AttributionMap {
  try {
    const parsed = new URL(url, "https://example.com");
    const params = parsed.searchParams;
    const result: AttributionMap = {};

    for (const key of ALLOWED_KEYS) {
      const raw = params.get(key);
      if (raw && raw.trim().length > 0) {
        const sanitized = sanitizeValue(raw.trim());
        if (sanitized.length > 0) {
          result[key] = sanitized;
        }
      }
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Очищает строку: обрезает длину, удаляет небезопасные символы.
 * Чистая функция.
 */
export function sanitizeValue(value: string): string {
  return value.replace(SAFE_CHARS, "").slice(0, MAX_VALUE_LENGTH);
}

/**
 * Сохраняет атрибуцию в sessionStorage.
 * Безопасно: при ошибке storage (недоступен, квота) молча проглатывает.
 */
export function saveAttribution(attribution: AttributionMap): void {
  if (typeof window === "undefined") return;
  try {
    const existing = loadAttribution();
    const merged = { ...existing, ...attribution };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Storage недоступен — игнорируем
  }
}

/**
 * Загружает атрибуцию из sessionStorage.
 * Чистая функция (относительно — зависит от storage).
 */
export function loadAttribution(): AttributionMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    // Фильтруем только разрешённые ключи
    const result: AttributionMap = {};
    for (const key of ALLOWED_KEYS) {
      const v = parsed[key];
      if (typeof v === "string" && v.length > 0) {
        result[key] = v;
      }
    }
    if (typeof parsed.landingPage === "string" && parsed.landingPage.startsWith("/")) {
      result.landingPage = parsed.landingPage.slice(0, MAX_VALUE_LENGTH);
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Очищает сохранённую атрибуцию (например, после отправки формы).
 */
export function clearAttribution(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // игнорируем
  }
}

/**
 * Возвращает объект attribution для включения в payload записи.
 * Содержит только разрешённые поля, без пустых значений.
 */
export function buildAttributionPayload(): AttributionMap {
  return loadAttribution();
}

/**
 * Извлекает UTM из текущего URL страницы и сохраняет.
 * Вызывать при загрузке лендинга (один раз).
 */
export function captureAttributionFromCurrentPage(): void {
  if (typeof window === "undefined") return;
  const attribution = extractAttribution(window.location.href);
  if (!loadAttribution().landingPage) {
    attribution.landingPage = window.location.pathname.slice(0, MAX_VALUE_LENGTH);
  }
  if (Object.keys(attribution).length > 0) {
    saveAttribution(attribution);
  }
}
