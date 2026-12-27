import type { TenantId } from "../../ai-business-director-core/src/contracts";
import type { BusinessDiscoveryContext, BusinessDiscoverySource, DiscoveryObservation, DiscoverySourceRequest } from "./discovery-engine";

const BLOCKED_PATH = /\/(?:admin|api|booking|bookings|payment|payments|checkout|account|profile|patient|patients|blog|articles)(?:\/|$)/i;

function stripHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|form|nav|footer|header)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function safeUrl(value: string, allowedHosts: readonly string[]): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        !allowedHosts.includes(url.hostname.toLowerCase()) || BLOCKED_PATH.test(url.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Fetches only explicitly allowlisted public business pages. It never follows
 * redirects, sends cookies, visits admin/booking/payment/blog routes, or reads
 * customer/patient data. Hostnames are deployment-controlled, not owner input.
 */
export class PublicWebsiteDiscoverySource implements BusinessDiscoverySource {
  readonly id = "public-website";
  readonly capabilities = ["business.public_website.read"] as const;

  constructor(private readonly options: {
    allowedHosts: readonly string[];
    fetchImpl?: typeof fetch;
    maxPages?: number;
    maxBytes?: number;
  }) {
    if (!options.allowedHosts.length || options.allowedHosts.some(host => !/^[a-z0-9.-]+$/i.test(host))) {
      throw new Error("public_website_discovery_host_allowlist_required");
    }
  }

  async collect(request: DiscoverySourceRequest): Promise<DiscoveryObservation[]> {
    const urls = request.context.publicWebsiteUrls ?? [];
    const candidates = urls.map(value => safeUrl(value, this.options.allowedHosts)).filter((url): url is URL => Boolean(url));
    const unique = [...new Map(candidates.map(url => [url.toString(), url])).values()]
      .slice(0, this.options.maxPages ?? 6);
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const observations: DiscoveryObservation[] = [];

    for (const url of unique) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "text/html", "User-Agent": "AI-Business-Director-Discovery/1.0" },
        });
        if (!response.ok || !response.headers.get("content-type")?.toLowerCase().includes("text/html")) continue;
        const declaredLength = Number(response.headers.get("content-length") ?? 0);
        const maxBytes = this.options.maxBytes ?? 256_000;
        if (declaredLength > maxBytes || !response.body) continue;
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) {
            await reader.cancel();
            chunks.length = 0;
            break;
          }
          chunks.push(value);
        }
        if (!chunks.length) continue;
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const text = stripHtml(new TextDecoder("utf-8", { fatal: false }).decode(bytes)).slice(0, 1800);
        if (text.length < 80) continue;
        const observedAt = response.headers.get("last-modified") && Number.isFinite(Date.parse(response.headers.get("last-modified")!))
          ? new Date(response.headers.get("last-modified")!).toISOString()
          : request.generatedAt;
        observations.push({
          id: `website:${request.tenantId}:${observations.length + 1}`,
          tenantId: request.tenantId,
          source: "public-website",
          observedAt,
          collectedAt: request.generatedAt,
          dataClass: "public_business",
          summary: `Public page ${url.pathname}: ${text}`,
          reference: url.toString(),
        });
      } catch {
        // One unavailable page must not prevent collection from other public pages.
      } finally {
        clearTimeout(timeout);
      }
    }
    return observations;
  }
}
