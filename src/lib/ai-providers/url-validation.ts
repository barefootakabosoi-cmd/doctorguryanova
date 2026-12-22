// URL validation for AI provider base URLs
// Protects against SSRF attacks by restricting allowed targets

import { isIPv4, isIPv6 } from "net";

// Private/reserved IPv4 ranges
const PRIVATE_RANGES: Array<{ start: number; end: number }> = [
  { start: 0x00000000, end: 0x00ffffff },       // 0.0.0.0/8
  { start: 0x0a000000, end: 0x0affffff },         // 10.0.0.0/8
  { start: 0x7f000000, end: 0x7fffffff },         // 127.0.0.0/8
  { start: 0xa9fe0000, end: 0xa9feffff },         // 169.254.0.0/16
  { start: 0xac100000, end: 0xac1fffff },         // 172.16.0.0/12
  { start: 0xc0a80000, end: 0xc0a8ffff },         // 192.168.0.0/16
  { start: 0xc0000000, end: 0xc00000ff },         // 192.0.0.0/24
  { start: 0xc0000200, end: 0xc00002ff },         // 192.0.2.0/24
  { start: 0xc0586300, end: 0xc05863ff },         // 192.88.99.0/24
  { start: 0xcb007100, end: 0xcb0071ff },         // 203.0.113.0/24
  { start: 0xe0000000, end: 0xefffffff },         // 224.0.0.0/4
  { start: 0xf0000000, end: 0xffffffff },         // 240.0.0.0/4
];

function ip4ToInt(ip: string): number | null {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isPrivateIPv4(ip: string): boolean {
  const int = ip4ToInt(ip);
  if (int === null) return false;
  return PRIVATE_RANGES.some(r => int >= r.start && int <= r.end);
}

function isPrivateIPv6(ip: string): boolean {
  // Check for common private IPv6 patterns
  const normalized = ip.toLowerCase();
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true; // loopback
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // unique local
  if (normalized.startsWith("fe80")) return true; // link-local
  return false;
}

export interface URLValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validates a base URL for AI provider API calls.
 * Blocks private IPs, loopback, and non-HTTPS URLs in production.
 * Allows HTTP only in development for local testing.
 */
export function validateBaseUrl(urlStr: string): URLValidationResult {
  if (!urlStr || urlStr.trim().length === 0) {
    return { valid: false, error: "URL не указан" };
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return { valid: false, error: "Некорректный URL" };
  }

  // Check protocol
  const isDev = process.env.NODE_ENV === "development";

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { valid: false, error: `Неподдерживаемый протокол: ${parsed.protocol}. Разрешены только HTTP и HTTPS.` };
  }

  if (!isDev && parsed.protocol !== "https:") {
    return { valid: false, error: "В production разрешён только HTTPS" };
  }

  // Check hostname
  const hostname = parsed.hostname.toLowerCase();

  // Block empty hostname
  if (!hostname) {
    return { valid: false, error: "Некорректный URL: отсутствует имя хоста" };
  }

  // Block localhost and loopback in production
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "0.0.0.0") {
    if (isDev) {
      // Allow in development for local testing
      return { valid: true };
    }
    return { valid: false, error: "Запрещён локальный адрес. Используйте внешний URL провайдера." };
  }

  // Block private IPs
  if (isIPv4(hostname)) {
    if (isPrivateIPv4(hostname)) {
      return { valid: false, error: "Запрещён частный IP-адрес. Используйте внешний URL провайдера." };
    }
  } else if (isIPv6(hostname)) {
    if (isPrivateIPv6(hostname)) {
      return { valid: false, error: "Запрещён частный IPv6-адрес. Используйте внешний URL провайдера." };
    }
  } else {
    // It's a hostname — check for common dangerous patterns
    if (hostname.endsWith(".local") || hostname.endsWith(".internal") || hostname.endsWith(".lan")) {
      return { valid: false, error: "Запрещён внутренний домен. Используйте внешний URL провайдера." };
    }
  }

  return { valid: true };
}
