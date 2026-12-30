// Real limited crawl of production sitemap/robots/pages
// Reads live https://doctorguryanova.ru — no GSC/Webmaster API
import type { SeoIssue, PageRow, SearchQueryRow, SourceState, SeoData, Recommendation } from "./types";
import type { MarketingPeriod } from "./types";
import { memo, invalidateCache } from "./cache";
import { getPeriodInfo } from "./period";
import { SITE_URL } from "@/lib/site";
import { getPageStats, getSearchQueries } from "./metrika";
import { getGoogleSearchConsoleData } from "./search-console";
import { getYandexWebmasterData } from "./yandex-webmaster";
import type { SearchProviderCredentialAccess } from "./search-provider-access";
import { Readable } from "node:stream";
import type { RequestOptions } from "node:http";
import type dns from "dns";

const SEO_CACHE_TTL = 300_000; // 5 min
const CRAWL_TIMEOUT = 10_000;

interface PageMeta {
  url: string;
  title: string | null;
  description: string | null;
  h1: string[];
  canonical: string | null;
  noindex: boolean;
  httpStatus: number;
  internalLinks: string[];
  hasJsonLd: boolean;
  xRobotsTag?: string;
}

interface SitemapEntry {
  url: string;
  lastmod: string | null;
}

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const MAX_SITEMAP_DEPTH = 3;
const MAX_SITEMAP_FILES = 20;
const MAX_SITEMAP_ENTRIES = 5000;
const ALLOWED_CONTENT_TYPES = ["text/html", "text/xml", "application/xml", "text/plain"];
const ALLOWED_HOSTS: ReadonlySet<string> = (() => {
  try {
    const u = new URL(SITE_URL);
    const hosts = [u.hostname];
    if (!u.hostname.startsWith("www.")) hosts.push(`www.${u.hostname}`);
    return new Set(hosts);
  } catch {
    return new Set(["doctorguryanova.ru", "www.doctorguryanova.ru"]);
  }
})();

export function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some(isNaN)) return false;
  const [a, b, c, d] = parts;
  if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return false;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 240) return true;
  return false;
}

export function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "0:0:0:0:0:0:0:1") return true;
  const hextRe = lower.match(/^([0-9a-f]{1,4}):/);
  if (hextRe) {
    const val = parseInt(hextRe[1], 16);
    if (val >= 0xfe80 && val <= 0xfebf) return true;
    if (val >= 0xfc00 && val <= 0xfdff) return true;
    if (val >= 0xff00) return true;
    if (val === 0x2001 && lower.startsWith("2001:db8")) return true;
    if (val === 0x2002) return true;
  }
  if (lower === "::" || lower === "0:0:0:0:0:0:0:0") return true;
  return false;
}

export function parseObfuscatedIPv4(str: string): string | null {
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(str)) return str;
  if (/^0x[0-9a-fA-F]+$/.test(str)) {
    const n = parseInt(str, 16);
    if (!isNaN(n) && n >= 0 && n <= 0xffffffff) return [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join(".");
    return null;
  }
  if (/^0[0-7]+$/.test(str)) {
    const n = parseInt(str, 8);
    if (!isNaN(n) && n >= 0 && n <= 0xffffffff) return [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join(".");
    return null;
  }
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    if (n >= 0 && n <= 0xffffffff) return [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join(".");
    return null;
  }
  return null;
}

export function isPrivateIP(ip: string): boolean {
  const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4Mapped) return isPrivateIPv4(v4Mapped[1]);
  const v4MappedObf = ip.match(/^::ffff:(.+)$/i);
  if (v4MappedObf) {
    const parsed = parseObfuscatedIPv4(v4MappedObf[1]);
    if (parsed) return isPrivateIPv4(parsed);
    return true;
  }
  const v4MappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (v4MappedHex) {
    const high = parseInt(v4MappedHex[1], 16);
    const low = parseInt(v4MappedHex[2], 16);
    return isPrivateIPv4(`${high >>> 8}.${high & 0xff}.${low >>> 8}.${low & 0xff}`);
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return isPrivateIPv4(ip);
  if (ip.includes(":")) return isPrivateIPv6(ip);
  const parsed = parseObfuscatedIPv4(ip);
  if (parsed) return isPrivateIPv4(parsed);
  return false;
}

async function resolveAndCheckHost(hostname: string): Promise<
  { ok: true; ip: string; family: number } | { ok: false; reason: string }
> {
  try {
    const dns = await import("dns/promises");
    const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
    if (addresses.length === 0) {
      return { ok: false as const, reason: "DNS resolution returned no addresses" };
    }
    for (const { address } of addresses) {
      if (isPrivateIP(address)) {
        return { ok: false as const, reason: `DNS address ${address} is private/reserved` };
      }
    }
    const v4 = addresses.find((a) => a.family === 4);
    const chosen = v4 ?? addresses[0];
    if (!chosen || typeof chosen.address !== 'string' || (chosen.family !== 4 && chosen.family !== 6)) {
      return { ok: false as const, reason: 'DNS resolution returned invalid address entry' };
    }
    return { ok: true as const, ip: chosen.address, family: chosen.family };
  } catch (e: any) {
    return { ok: false as const, reason: e?.message || "DNS resolution failed" };
  }
}

export let _request: typeof nodeHttpRequest = nodeHttpRequest;

export function __setRequestTransport(t: typeof nodeHttpRequest): void {
  _request = t;
}

export function isAllowedUrl(urlStr: string): { allowed: boolean; reason?: string } {
  let url: URL;
  try { url = new URL(urlStr); } catch {
    return { allowed: false, reason: "Invalid URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { allowed: false, reason: "Only http/https protocols allowed" };
  }
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    return { allowed: false, reason: `Host ${url.hostname} not in allowed list` };
  }
  if (url.port) {
    const port = parseInt(url.port, 10);
    if ((url.protocol === "https:" && port !== 443) || (url.protocol === "http:" && port !== 80)) {
      return { allowed: false, reason: "Non-standard port" };
    }
  }
  if (url.username || url.password) {
    return { allowed: false, reason: "Credentials in URL not allowed" };
  }
  return { allowed: true };
}

interface SafeHttpResponse {
  ok: boolean;
  status: number;
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}

export type LookupCallback = (
  hostname: string,
  options: dns.LookupOptions,
  cb: (err: Error | null, address: string | dns.LookupAddress[], family?: number) => void,
) => void;

export type RequestTransport = (
  url: string,
  options: {
    lookup: LookupCallback;
    signal: AbortSignal;
    headers: Record<string, string>;
  },
) => Promise<SafeHttpResponse>;

async function nodeHttpRequest(
  urlStr: string,
  options: {
    lookup: LookupCallback;
    signal: AbortSignal;
    headers: Record<string, string>;
  },
): Promise<SafeHttpResponse> {
  const url = new URL(urlStr);
  const isHttps = url.protocol === "https:";
  const mod = isHttps ? await import("node:https") : await import("node:http");

  return new Promise<SafeHttpResponse>((resolvePromise, rejectPromise) => {
    let settled = false;

    const reqOptions: RequestOptions & { servername?: string; lookup?: LookupCallback } = {
      method: "GET",
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      lookup: options.lookup,
      headers: {
        ...options.headers,
        "Host": url.host,
      },
      servername: url.hostname,
    };

    const req = mod.request(reqOptions);

    const onAbort = () => {
      if (!req.destroyed) {
        req.destroy(options.signal.reason instanceof Error ? options.signal.reason : new Error("Aborted"));
      }
    };
    if (options.signal.aborted) {
      onAbort();
    } else {
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    req.on("response", (incomingMessage) => {
      if (settled) return;
      const status = incomingMessage.statusCode ?? 0;
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(incomingMessage.headers)) {
        if (typeof value === "string") {
          responseHeaders.set(key, value);
        } else if (Array.isArray(value)) {
          responseHeaders.set(key, value.join(", "));
        }
      }

      let webBody: ReadableStream<Uint8Array> | null = null;
      try {
        webBody = Readable.toWeb(incomingMessage) as ReadableStream<Uint8Array>;
      } catch (error) {
        incomingMessage.destroy(error instanceof Error ? error : new Error("Unable to read response body"));
        settled = true;
        rejectPromise(error);
        return;
      }

      let textPromise: Promise<string> | null = null;

      settled = true;
      resolvePromise({
        ok: status >= 200 && status < 300,
        status,
        headers: responseHeaders,
        body: webBody,
        text: () => {
          if (!textPromise) {
            textPromise = new Promise<string>((resolveText, rejectText) => {
              const chunks: Buffer[] = [];
              incomingMessage.on("data", (chunk: Buffer) => chunks.push(chunk));
              incomingMessage.on("end", () => resolveText(Buffer.concat(chunks).toString("utf-8")));
              incomingMessage.on("error", rejectText);
            });
          }
          return textPromise;
        },
      });
    });

    req.on("error", (err: Error) => {
      if (!settled) {
        settled = true;
        rejectPromise(err);
      }
    });

    req.end();
  });
}

export function pinnedLookup(ip: string, family: number): LookupCallback {
  return (
    _hostname: string,
    _opts: dns.LookupOptions,
    cb: (err: Error | null, address: string | dns.LookupAddress[], family?: number) => void,
  ) => {
    if (_opts.all === true) {
      cb(null, [{ address: ip, family }]);
    } else {
      cb(null, ip, family);
    }
  };
}

async function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

interface BodyReadable {
  body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}

async function readBodyWithLimit(res: BodyReadable, maxBytes: number, signal: AbortSignal): Promise<string> {
  if (!res.body) {
    const text = await withAbort(res.text(), signal);
    if (new TextEncoder().encode(text).length > maxBytes) throw new Error(`Response body exceeded ${maxBytes} bytes`);
    return text;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await withAbort(reader.read(), signal);
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Response body exceeded ${maxBytes} bytes`);
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  }
  return chunks.join("");
}

export async function safeFetch(url: string, timeoutMs = CRAWL_TIMEOUT): Promise<{ ok: boolean; status: number; text: string; headers: Record<string, string>; error?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException("Timeout", "AbortError")), timeoutMs);
  try {
    const check = isAllowedUrl(url);
    if (!check.allowed) return { ok: false, status: 0, text: "", headers: {}, error: check.reason };

    const urlObj = new URL(url);
    const dnsResult = await withAbort(resolveAndCheckHost(urlObj.hostname), controller.signal);
    if (!dnsResult.ok) return { ok: false, status: 0, text: "", headers: {}, error: dnsResult.reason };

    let pinnedIp = dnsResult.ip;
    let pinnedFamily = dnsResult.family;
    let currentUrl = url;
    let redirectCount = 0;

    while (redirectCount <= MAX_REDIRECTS) {
    try {
      const res = await _request(currentUrl, {
        lookup: pinnedLookup(pinnedIp, pinnedFamily),
        signal: controller.signal,
        headers: { "User-Agent": "MarketingCabinet/1.0" },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          res.body?.cancel().catch(() => {});
          return { ok: false, status: res.status, text: "", headers: {}, error: "Redirect without Location header" };
        }
        const redirectUrl = new URL(location, currentUrl).href;
        const redirectCheck = isAllowedUrl(redirectUrl);
        if (!redirectCheck.allowed) {
          res.body?.cancel().catch(() => {});
          return { ok: false, status: res.status, text: "", headers: {}, error: `Redirect blocked: ${redirectCheck.reason}` };
        }
        const redirectUrlObj = new URL(redirectUrl);
        const redirectDns = await withAbort(resolveAndCheckHost(redirectUrlObj.hostname), controller.signal);
        if (!redirectDns.ok) {
          res.body?.cancel().catch(() => {});
          return { ok: false, status: res.status, text: "", headers: {}, error: `Redirect target DNS: ${redirectDns.reason}` };
        }
        pinnedIp = redirectDns.ip;
        pinnedFamily = redirectDns.family;
        currentUrl = redirectUrl;
        redirectCount++;
        res.body?.cancel().catch(() => {});
        continue;
      }

      const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (ct && !ALLOWED_CONTENT_TYPES.includes(ct)) {
        res.body?.cancel().catch(() => {});
        return { ok: false, status: res.status, text: "", headers: {}, error: `Blocked content-type: ${ct}` };
      }

      const cl = res.headers.get("content-length");
      if (cl) {
        const len = parseInt(cl, 10);
        if (!isNaN(len) && len > MAX_BODY_BYTES) {
          res.body?.cancel().catch(() => {});
          return { ok: false, status: res.status, text: "", headers: {}, error: `Content-Length ${len} exceeds ${MAX_BODY_BYTES}` };
        }
      }

      let text: string;
      try {
        text = await readBodyWithLimit(res, MAX_BODY_BYTES, controller.signal);
      } catch (e: any) {
        res.body?.cancel().catch(() => {});
        return { ok: false, status: res.status, text: "", headers: {}, error: e?.name === "AbortError" ? "Timeout" : e?.message || "Body read failed" };
      }

      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      return { ok: res.ok, status: res.status, text, headers };
    } catch (e: any) {
      if (e?.name === "AbortError") return { ok: false, status: 0, text: "", headers: {}, error: "Timeout" };
      return { ok: false, status: 0, text: "", headers: {}, error: e?.message || "Fetch error" };
    }
  }
    return { ok: false, status: 0, text: "", headers: {}, error: "Too many redirects" };
  } catch (e: any) {
    if (e?.name === "AbortError") return { ok: false, status: 0, text: "", headers: {}, error: "Timeout" };
    return { ok: false, status: 0, text: "", headers: {}, error: e?.message || "Fetch error" };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchWithTimeout(url: string, timeoutMs = CRAWL_TIMEOUT): Promise<{ ok: boolean; status: number; text: string; headers: Record<string, string> }> {
  const result = await safeFetch(url, timeoutMs);
  return { ok: result.ok, status: result.status, text: result.text, headers: result.headers };
}

function extractMeta(html: string, baseUrl: string, httpStatus: number, responseHeaders: Record<string, string>): PageMeta {
  const title = extractTagContent(html, "title");
  const description = extractMetaContent(html, "description");
  const h1 = extractAllTagContent(html, "h1");
  const canonical = normaliseUrl(extractLinkHref(html, "canonical"));
  const xRobots = (responseHeaders["x-robots-tag"] || "").toLowerCase();
  const metaRobots = extractMetaContent(html, "robots")?.toLowerCase() || "";
  const noindex = metaRobots.includes("noindex") || xRobots.includes("noindex");
  // JSON-LD: only valid JSON inside <script type="application/ld+json">
  let hasJsonLd = false;
  const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch;
  while ((ldMatch = ldRegex.exec(html)) !== null) {
    try {
      JSON.parse(ldMatch[1].trim());
      hasJsonLd = true;
      break;
    } catch {
      // not valid JSON — not counted as JSON-LD
    }
  }

  const links: string[] = [];
  const linkRegex = /<a[^>]+href=["']([^"']+)["']/gi;
  let match;
  while ((match = linkRegex.exec(html)) !== null) {
    const href = match[1].trim();
    if (href && !href.startsWith("#") && !href.startsWith("javascript:") && !href.startsWith("tel:") && !href.startsWith("mailto:")) {
      try {
        const absolute = new URL(href, baseUrl);
        const siteHost = new URL(SITE_URL).hostname;
        if (absolute.hostname === siteHost || absolute.hostname === `www.${siteHost}`) {
          const nu = normaliseUrl(absolute.href); if (nu) links.push(nu);
        }
      } catch { /* skip invalid */ }
    }
  }

  return { url: baseUrl, title, description, h1, canonical, noindex, httpStatus, internalLinks: [...new Set(links)], hasJsonLd, xRobotsTag: xRobots || undefined as string | undefined };
}

function normaliseUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    // Normalise trailing slash: remove for paths longer than 1 char, keep for "/"
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.replace(/\/+$/, "");
    }
    return u.href;
  } catch { return url; }
}

function extractTagContent(html: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}[^>]*>([^<]*)<\\/${tag}>`, "i");
  const match = html.match(regex);
  return match ? match[1].trim().slice(0, 300) : null;
}

function extractAllTagContent(html: string, tag: string): string[] {
  const regex = new RegExp(`<${tag}[^>]*>([^<]*)<\\/${tag}>`, "gi");
  const results: string[] = [];
  let match;
  while ((match = regex.exec(html)) !== null) {
    results.push(match[1].trim());
  }
  return results;
}

function extractMetaContent(html: string, name: string): string | null {
  const regex = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']*)["']`, "i");
  const match = html.match(regex);
  if (match) return match[1].trim().slice(0, 500);
  const regex2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${name}["']`, "i");
  const match2 = html.match(regex2);
  return match2 ? match2[1].trim().slice(0, 500) : null;
}

function extractLinkHref(html: string, rel: string): string | null {
  const regex = new RegExp(`<link[^>]+rel=["']${rel}["'][^>]+href=["']([^"']+)["']`, "i");
  const match = html.match(regex);
  if (match) return match[1].trim();
  const regex2 = new RegExp(`<link[^>]+href=["']([^"']+)["'][^>]+rel=["']${rel}["']`, "i");
  const match2 = html.match(regex2);
  return match2 ? match2[1].trim() : null;
}

// ---- Sitemap parsing ----

async function fetchSitemapUrls(): Promise<{ entries: SitemapEntry[]; error?: string }> {
  const base = SITE_URL.replace(/\/$/, "");
  const entries: SitemapEntry[] = [];
  let error: string | undefined;

  // Fetch robots.txt first
  const robots = await fetchWithTimeout(`${base}/robots.txt`, 5_000);
  if (!robots.ok) {
    error = robots.status !== 0
      ? `robots.txt вернул HTTP ${robots.status}`
      : "Не удалось загрузить robots.txt — сетевая ошибка";
  }

  if (robots.ok) {
    const sitemapMatch = robots.text.match(/Sitemap:\s*(\S+)/i);
    if (sitemapMatch) {
      const result = await parseSitemap(sitemapMatch[1].trim());
      entries.push(...result.entries);
      if (result.error) error = result.error;
    }
  }

  // Fallback to /sitemap.xml
  if (entries.length === 0) {
    const result = await parseSitemap(`${base}/sitemap.xml`);
    entries.push(...result.entries);
    if (result.error && !error) error = result.error;
  }

  // Ultimate fallback
  if (entries.length === 0) {
    const fallbackUrls = [
      `${base}/`, `${base}/blog`, `${base}/privacy`, `${base}/requisites`,
      `${base}/nevrologiya`, `${base}/refleksoterapiya`, `${base}/integrativnaya-meditsina`,
      `${base}/nutritsiologiya`, `${base}/kompleksnaya-konsultatsiya`,
    ];
    for (const u of fallbackUrls) entries.push({ url: u, lastmod: null });
  }

  return { entries: [...new Map(entries.map((e) => [normaliseUrl(e.url) || e.url, e])).values()], error };
}

async function parseSitemap(
  sitemapUrl: string,
  depth = 0,
  budget = { remaining: MAX_SITEMAP_FILES },
): Promise<{ entries: SitemapEntry[]; error?: string }> {
  if (depth > MAX_SITEMAP_DEPTH || budget.remaining <= 0) {
    return { entries: [], error: "Превышен лимит вложенности или количества sitemap" };
  }
  budget.remaining--;
  const res = await fetchWithTimeout(sitemapUrl, 8_000);
  if (!res.ok) {
    return {
      entries: [],
      error: res.status !== 0
        ? `sitemap ${sitemapUrl} HTTP ${res.status}`
        : "Не удалось загрузить sitemap — сетевая ошибка",
    };
  }

  const entries: SitemapEntry[] = [];

  if (res.text.includes("<sitemapindex") || res.text.includes("<SitemapIndex")) {
    const locRegex = /<loc>([^<]+)<\/loc>/gi;
    let match;
    while ((match = locRegex.exec(res.text)) !== null) {
      if (budget.remaining <= 0) break;
      const child = await parseSitemap(match[1].trim(), depth + 1, budget);
      entries.push(...child.entries);
      if (entries.length >= MAX_SITEMAP_ENTRIES) break;
    }
  } else {
    const locRegex = /<loc>([^<]+)<\/loc>/gi;
    const lastmodRegex = /<lastmod>([^<]+)<\/lastmod>/gi;
    const locs: string[] = [];
    const lastmods: string[] = [];
    let match;
    while ((match = locRegex.exec(res.text)) !== null) locs.push(match[1].trim());
    while ((match = lastmodRegex.exec(res.text)) !== null) lastmods.push(match[1].trim());
    for (let i = 0; i < locs.length; i++) {
      entries.push({ url: locs[i], lastmod: lastmods[i] || null });
    }
  }

  return { entries: entries.slice(0, MAX_SITEMAP_ENTRIES) };
}

// ---- Crawl pages ----

async function crawlPages(urls: string[], maxPages = 25): Promise<PageMeta[]> {
  const pages: PageMeta[] = [];
  const toCrawl = urls.slice(0, maxPages);

  const results = await Promise.allSettled(
    toCrawl.map((url) =>
      fetchWithTimeout(url).then((res) => extractMeta(res.text, url, res.status, res.headers))
    )
  );

  for (const r of results) {
    if (r.status === "fulfilled") pages.push(r.value);
  }

  return pages;
}

// ---- URL classification ----

function classifyUrl(url: string): PageRow["type"] {
  const base = SITE_URL.replace(/\/$/, "");
  const path = url.replace(base, "").replace(/\/$/, "") || "/";

  if (path === "/") return "home";
  if (path.startsWith("/blog/")) return "article";
  if (["/blog", "/privacy", "/requisites"].includes(path)) return path === "/blog" ? "blog" : "legal";
  if (["/nevrologiya", "/refleksoterapiya", "/integrativnaya-meditsina", "/nutritsiologiya", "/kompleksnaya-konsultatsiya"].includes(path)) return "service";
  return "other";
}

// ---- Public API ----

export async function crawlSitemap(
  signal?: AbortSignal
): Promise<{ entries: SitemapEntry[]; pages: PageMeta[]; error?: string }> {
  return memo("seo:crawl", SEO_CACHE_TTL, async () => {
    const { entries, error } = await fetchSitemapUrls();
    const urls = entries.map((e) => e.url);
    const pages = await crawlPages(urls);
    return { entries, pages, error };
  });
}

export async function getSeoData(
  period: MarketingPeriod,
  signal?: AbortSignal,
  credentialAccess?: SearchProviderCredentialAccess,
): Promise<SeoData> {
  const cacheKey = `seo:data:${credentialAccess?.tenantId ?? "unscoped"}:${period}`;
  return memo(cacheKey, SEO_CACHE_TTL, async () => {
    const pi = getPeriodInfo(period);

    const sources: SourceState[] = [
      { id: "seo-crawl", label: "SEO-аудит", status: "ok", updatedAt: new Date().toISOString() },
    ];

    const metrikaDataPromise = credentialAccess
      ? credentialAccess.withYandexMetrika(async config => {
          const [queries, pages] = await Promise.all([
            getSearchQueries(period, 30, signal, config, credentialAccess.tenantId),
            getPageStats(period, 50, signal, config, credentialAccess.tenantId),
          ]);
          return { queries, pages };
        }).then(async result => {
          if (result) return result;
          const [queries, pages] = await Promise.all([
            getSearchQueries(period, 30, signal, null, credentialAccess.tenantId),
            getPageStats(period, 50, signal, null, credentialAccess.tenantId),
          ]);
          return { queries, pages };
        })
      : Promise.all([
          getSearchQueries(period, 30, signal, null),
          getPageStats(period, 50, signal, null),
        ]).then(([queries, pages]) => ({ queries, pages }));

    const [crawlResult, metrikaData, googleData, yandexData] = await Promise.all([
      crawlSitemap(signal),
      metrikaDataPromise,
      credentialAccess
        ? credentialAccess.withGoogleSearchConsole(credentials => getGoogleSearchConsoleData(period, credentials))
            .then(result => result ?? getGoogleSearchConsoleData(period, null))
        : getGoogleSearchConsoleData(period, null),
      credentialAccess
        ? credentialAccess.withYandexWebmaster(token => getYandexWebmasterData(token))
            .then(result => result ?? getYandexWebmasterData(null))
        : getYandexWebmasterData(null),
    ]);
    const metrikaQueries = metrikaData.queries;
    const pageStats = metrikaData.pages;
    const queries = [...metrikaQueries, ...googleData.rows, ...yandexData.rows];
    sources.push(googleData.source, yandexData.source);

    if (crawlResult.error) {
      sources[0] = { ...sources[0], status: "error", message: crawlResult.error };
    } else {
      const totalPages = crawlResult.pages.length;
      const pageBadNet = crawlResult.pages.filter(function(p) { return p.httpStatus === 0; }).length;
      const pageOk = crawlResult.pages.filter(function(p) { return p.httpStatus >= 200 && p.httpStatus < 400; }).length;
      if (totalPages > 0 && pageOk === 0) {
        sources[0] = { ...sources[0], status: "error", message: "Не удалось загрузить ни одной страницы — все запросы завершились сетевой ошибкой" };
      } else if (pageBadNet > 0) {
        sources[0] = { ...sources[0], status: "partial", message: pageBadNet + " из " + totalPages + " страниц не загружены из-за сетевых ошибок" };
      }
    }

    const base = SITE_URL.replace(/\/$/, "");

    // Build URL → lastmod map
    const lastmodMap = new Map<string, string | null>();
    for (const e of crawlResult.entries) lastmodMap.set(normaliseUrl(e.url) || e.url, e.lastmod);

    // Build page stats map
    const pageStatsMap = new Map<string, { visits: number; previousVisits: number | null; searchVisits: number | null }>();
    for (const ps of pageStats) pageStatsMap.set(ps.url, ps);

    // Merge crawl + stats
    const allUrls = [...new Set([
      ...crawlResult.entries.map((e) => normaliseUrl(e.url) || e.url),
      ...pageStats.map((p) => p.url),
    ])];

    const pages: PageRow[] = allUrls.map((url) => {
      const meta = crawlResult.pages.find((p) => normaliseUrl(p.url) === url);
      const stats = pageStatsMap.get(url);
      const lastmod = lastmodMap.get(url);
      return {
        url,
        type: classifyUrl(url),
        visits: stats?.visits ?? null,
        previousVisits: stats?.previousVisits ?? null,
        searchVisits: stats?.searchVisits ?? null,
        changePct: stats?.visits != null && stats?.previousVisits != null && stats.previousVisits > 0
          ? Math.round(((stats.visits - stats.previousVisits) / stats.previousVisits) * 1000) / 10
          : null,
        conversions: null,
        topQueries: [],
        updatedAt: lastmod || null,
      };
    }).sort((a, b) => (b.visits ?? 0) - (a.visits ?? 0));

    // Issues
    const issues: SeoIssue[] = [];
    const titleMap = new Map<string, string[]>();
    const descMap = new Map<string, string[]>();

    for (const p of crawlResult.pages) {
      // Skip failed fetches for content-level issues
      const fetchFailed = p.httpStatus === 0;

      // HTTP errors
      if (p.httpStatus >= 400 && p.httpStatus !== 0) {
        issues.push({
          id: `http-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: `HTTP ${p.httpStatus}`,
          description: `Страница вернула статус ${p.httpStatus}`,
          severity: "critical",
          impact: "Страница не индексируется",
          recommendation: "Проверьте URL и настройки сервера",
          status: "new",
        });
        continue; // skip other content checks for error pages
      }

      if (fetchFailed) continue;

      // noindex
      if (p.noindex) {
        issues.push({
          id: `noindex-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: "Страница закрыта от индексации (noindex)",
          description: `meta robots="noindex"${p.xRobotsTag ? ` + X-Robots-Tag: ${p.xRobotsTag}` : ""}`,
          severity: "high",
          impact: "Страница не попадает в поиск",
          recommendation: "Удалите noindex, если страница должна индексироваться",
          status: "new",
        });
      }

      // Track titles/descriptions for duplicates
      if (p.title) {
        const existing = titleMap.get(p.title) || [];
        existing.push(p.url);
        titleMap.set(p.title, existing);
      }
      if (p.description) {
        const existing = descMap.get(p.description) || [];
        existing.push(p.url);
        descMap.set(p.description, existing);
      }

      // Missing canonical
      if (!p.canonical && !p.noindex) {
        issues.push({
          id: `nocanon-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: "Отсутствует rel canonical",
          description: "Страница не указывает канонический URL",
          severity: "medium",
          impact: "Риск дублирования в индексе",
          recommendation: "Добавьте rel canonical на предпочтительную версию URL",
          status: "new",
        });
      }

      // Canonical mismatch
      if (p.canonical && normaliseUrl(p.canonical) !== normaliseUrl(p.url)) {
        issues.push({
          id: `canon-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: "Канонический URL ведёт на другую страницу",
          description: `rel canonical → ${p.canonical}`,
          severity: "medium",
          impact: "Поисковик может не индексировать эту страницу",
          recommendation: "Проверьте правильность канонического URL",
          status: "new",
        });
      }

      // H1 count
      if (p.h1.length > 1) {
        issues.push({
          id: `h1multi-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: `Несколько H1 (${p.h1.length})`,
          description: `Найдено ${p.h1.length} заголовков H1: ${p.h1.slice(0, 3).join(" | ")}`,
          severity: "low",
          impact: "Ухудшает структуру документа для SEO",
          recommendation: "Оставьте один H1 на страницу",
          status: "new",
        });
      }

      // Missing JSON-LD for services and articles
      const pageType = classifyUrl(p.url);
      if ((pageType === "service" || pageType === "article") && !p.hasJsonLd && !p.noindex) {
        issues.push({
          id: `jsonld-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: "Отсутствует JSON-LD разметка",
          description: pageType === "service" ? "Страница услуги без Schema.org MedicalBusiness" : "Статья без Schema.org Article",
          severity: "medium",
          impact: "Ухудшает представление в поиске (rich snippets)",
          recommendation: `Добавьте JSON-LD разметку типа ${pageType === "service" ? "MedicalBusiness" : "Article"}`,
          status: "new",
        });
      }
    }

    // Duplicate titles
    for (const [title, urls] of titleMap) {
      if (urls.length > 1) {
        issues.push({
          id: `duptitle-${title.slice(0, 30).replace(/[^a-z0-9]/gi, "-")}`,
          url: urls[0],
          title: "Дубликат title",
          description: `Title «${title.slice(0, 80)}» повторяется на ${urls.length} страницах: ${urls.join(", ")}`,
          severity: "medium",
          impact: "Путаница в результатах поиска",
          recommendation: "Сделайте title уникальным для каждой страницы",
          status: "new",
        });
      }
    }

    // Duplicate descriptions
    for (const [desc, urls] of descMap) {
      if (urls.length > 1) {
        issues.push({
          id: `dupdesc-${desc.slice(0, 30).replace(/[^a-z0-9]/gi, "-")}`,
          url: urls[0],
          title: "Дубликат meta description",
          description: `Description повторяется на ${urls.length} страницах: ${urls.join(", ")}`,
          severity: "low",
          impact: "Менее информативные сниппеты",
          recommendation: "Сделайте description уникальным",
          status: "new",
        });
      }
    }

    // Orphans: pages in sitemap but no internal links from crawled pages
    const crawledURLs = new Set(crawlResult.pages.map((p) => normaliseUrl(p.url)));
    const linkedURLs = new Set<string>();
    for (const p of crawlResult.pages) {
      for (const link of p.internalLinks) linkedURLs.add(link);
    }

    const orphans = crawlResult.entries
      .map((e) => normaliseUrl(e.url) || e.url)
      .filter((url) => crawledURLs.has(url) && !linkedURLs.has(url) && url !== base && url !== `${base}/`);

    if (orphans.length > 0) {
      issues.push({
        id: `orphans-${orphans.length}`,
        url: orphans[0],
        title: `${orphans.length} страниц без внутренних ссылок`,
        description: `Страницы есть в sitemap, но на них нет ссылок с других страниц сайта: ${orphans.slice(0, 5).join(", ")}${orphans.length > 5 ? ` и ещё ${orphans.length - 5}` : ""}`,
        severity: "medium",
        impact: "Поисковики могут хуже находить эти страницы",
        recommendation: "Добавьте внутренние ссылки на эти страницы",
        status: "new",
      });
    }

    // Broken links among crawled pages
    const brokenLinks: Array<{ from: string; to: string; status: number }> = [];
    for (const p of crawlResult.pages) {
      for (const link of p.internalLinks) {
        const target = crawlResult.pages.find((cp) => normaliseUrl(cp.url) === link);
        if (target && target.httpStatus >= 400) {
          brokenLinks.push({ from: p.url, to: link, status: target.httpStatus });
        }
      }
    }
    if (brokenLinks.length > 0) {
      const byTarget = new Map<string, typeof brokenLinks>();
      for (const bl of brokenLinks) {
        const arr = byTarget.get(bl.to) || [];
        arr.push(bl);
        byTarget.set(bl.to, arr);
      }
      for (const [target, sources] of byTarget) {
        issues.push({
          id: `brokenlink-${target.replace(/[^a-z0-9]/gi, "-").slice(0, 40)}`,
          url: target,
          title: `Битая ссылка (HTTP ${sources[0].status})`,
          description: `Страница ${sources.length > 1 ? `ведёт с ${sources.length} страниц` : `с ${sources[0].from}`} на битую страницу ${target}`,
          severity: "high",
          impact: "Ухудшает пользовательский опыт и индексацию",
          recommendation: "Обновите ссылки или добавьте редиректы",
          status: "new",
        });
      }
    }

    // Weak internal linking — recommendation, not error
    const weakLinked: PageRow[] = [];
    for (const p of crawlResult.pages) {
      const meta = crawlResult.pages.find((cp) => normaliseUrl(cp.url) === normaliseUrl(p.url));
      if (meta && meta.internalLinks.length <= 1 && !meta.noindex && p.httpStatus === 200) {
        weakLinked.push(pages.find((pr) => pr.url === normaliseUrl(p.url))!);
      }
    }

    // Sort issues
    const severityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
    issues.sort((a, b) => (severityOrder[a.severity] ?? 99) - (severityOrder[b.severity] ?? 99));

    // Recommendations from SEO
    const recommendations: Recommendation[] = [];
    for (const issue of issues.filter((i) => i.severity === "critical" || i.severity === "high").slice(0, 5)) {
      recommendations.push({
        id: `seo-${issue.id}`,
        kind: "seo",
        title: issue.title,
        reason: issue.description,
        href: issue.url,
        expectedEffect: "Улучшение индексации и ранжирования",
        priority: issue.severity === "critical" ? "high" : "medium",
        status: "new",
      });
    }

    return {
      period: pi,
      sources,
      queries,
      pages,
      issues: issues.slice(0, 50),
      recommendations,
    };
  });
}

export function clearSeoCache(): void {
  invalidateCache("seo:");
}
