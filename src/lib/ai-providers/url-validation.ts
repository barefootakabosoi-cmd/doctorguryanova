// URL validation for AI provider base URLs
// Protects against SSRF attacks by restricting allowed targets.
// Uses async DNS resolution to detect hostnames pointing to private IPs
// and validates the final IP before any connection attempt.
//
// Note: This provides strong protection but cannot fully prevent DNS rebinding
// at the application layer. The fetch is configured with redirect: "error"
// to prevent redirect-based bypass.

import { isIPv4, isIPv6 } from "net";
import { resolve4, resolve6 } from "dns/promises";

// Private/reserved IPv4 ranges (comprehensive)
const PRIVATE_RANGES: Array<{ start: number; end: number }> = [
  { start: 0x00000000, end: 0x00ffffff },       // 0.0.0.0/8         Current network
  { start: 0x0a000000, end: 0x0affffff },         // 10.0.0.0/8        Private
  { start: 0x7f000000, end: 0x7fffffff },         // 127.0.0.0/8       Loopback
  { start: 0xa9fe0000, end: 0xa9feffff },         // 169.254.0.0/16    Link-local
  { start: 0xac100000, end: 0xac1fffff },         // 172.16.0.0/12     Private
  { start: 0xc0a80000, end: 0xc0a8ffff },         // 192.168.0.0/16    Private
  { start: 0xc0000000, end: 0xc00000ff },         // 192.0.0.0/24      IETF
  { start: 0xc0000200, end: 0xc00002ff },         // 192.0.2.0/24      Documentation
  { start: 0xc0586300, end: 0xc05863ff },         // 192.88.99.0/24    IPv6 to IPv4 relay
  { start: 0xcb007100, end: 0xcb0071ff },         // 203.0.113.0/24    Documentation
  { start: 0xe0000000, end: 0xefffffff },         // 224.0.0.0/4       Multicast
  { start: 0xf0000000, end: 0xffffffff },         // 240.0.0.0/4       Reserved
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
  const normalized = ip.toLowerCase();
  // Remove IPv4-mapped prefix for checking
  const v4MappedPrefix = "::ffff:";
  let checkIp = normalized;
  if (normalized.startsWith(v4MappedPrefix)) {
    const v4Part = normalized.slice(v4MappedPrefix.length);
    if (isIPv4(v4Part)) return isPrivateIPv4(v4Part);
  }

  // ::1 loopback
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;
  // Unique local addresses (fc00::/7 → starts with fc or fd)
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
  // Link-local unicast (fe80::/10 → starts with fe80)
  if (normalized.startsWith("fe80")) return true;
  // IPv4-compatible IPv6 (::/96 excluding ::1)
  if (normalized.startsWith("::0.0.0.0") || normalized === "::") return true;
  // Discard prefix (100::/64)
  if (normalized.startsWith("100:")) return true;

  return false;
}

export interface URLValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Parse a hostname to check if it's a raw IP or a domain name.
 */
function parseHost(hostname: string): { type: "ipv4" | "ipv6" | "hostname"; value: string } {
  if (isIPv4(hostname)) return { type: "ipv4", value: hostname };
  if (isIPv6(hostname)) return { type: "ipv6", value: hostname };
  return { type: "hostname", value: hostname.toLowerCase() };
}

/**
 * Async DNS resolution: check if a hostname resolves to a private/blocked IP.
 * This is a best-effort check and may not catch DNS rebinding.
 */
async function resolveAndCheckHost(hostname: string): Promise<string | null> {
  try {
    // Try A records (IPv4)
    const v4Addrs = await resolve4(hostname);
    for (const addr of v4Addrs) {
      if (isPrivateIPv4(addr)) {
        return `Домен ${hostname} разрешается в частный IP-адрес (${addr})`;
      }
    }
  } catch { /* No A records or resolution failure — proceed */ }

  try {
    // Try AAAA records (IPv6)
    const v6Addrs = await resolve6(hostname);
    for (const addr of v6Addrs) {
      if (isPrivateIPv6(addr)) {
        return `Домен ${hostname} разрешается в частный IPv6-адрес`;
      }
    }
  } catch { /* No AAAA records — proceed */ }

  return null;
}

/**
 * Validates a base URL for AI provider API calls.
 * Blocks private IPs, loopback, and non-HTTPS URLs in production.
 * Uses async DNS resolution to detect hostnames pointing to internal addresses.
 * Allows HTTP only in development for local testing.
 *
 * Returns synchronously for IP addresses, async for hostnames needing DNS lookup.
 */
export async function validateBaseUrl(urlStr: string): Promise<URLValidationResult> {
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
  if (!hostname) {
    return { valid: false, error: "Некорректный URL: отсутствует имя хоста" };
  }

  const hostInfo = parseHost(hostname);

  // Handle raw IP addresses
  if (hostInfo.type === "ipv4") {
    if (isPrivateIPv4(hostInfo.value)) {
      return { valid: false, error: "Запрещён частный IP-адрес. Используйте внешний URL провайдера." };
    }
    return { valid: true };
  }

  if (hostInfo.type === "ipv6") {
    if (isPrivateIPv6(hostInfo.value)) {
      return { valid: false, error: "Запрещён частный IPv6-адрес. Используйте внешний URL провайдера." };
    }
    return { valid: true };
  }

  // Handle hostnames
  // Block local/internal TLDs
  if (hostInfo.value === "localhost") {
    if (isDev) return { valid: true };
    return { valid: false, error: "Запрещён локальный адрес. Используйте внешний URL провайдера." };
  }

  if (hostInfo.value.endsWith(".local") || hostInfo.value.endsWith(".internal") || hostInfo.value.endsWith(".lan")) {
    return { valid: false, error: "Запрещён внутренний домен. Используйте внешний URL провайдера." };
  }

  // Async DNS resolution check
  const dnsError = await resolveAndCheckHost(hostInfo.value);
  if (dnsError) {
    return { valid: false, error: dnsError };
  }

  return { valid: true };
}
