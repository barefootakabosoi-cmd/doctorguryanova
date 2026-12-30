import type { MarketingPeriod } from "./types";
import { getOverviewData } from "./overview";
import { getSeoData } from "./seo";
import { getContentData } from "./content";
import { getAdsData } from "./ads";
import { getConversionsData } from "./conversions";
import type { SearchProviderCredentialAccess } from "./search-provider-access";

export function escCsv(val: unknown): string {
  const s = String(val ?? "");
  if (["=", "+", "-", "@", "\t", "\r"].includes(s[0] ?? "")) {
    return `'${s}`;
  }
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const header = columns.map(escCsv).join(",");
  const body = rows.map((row) =>
    columns.map((col) => escCsv(row[col])).join(",")
  );
  return [header, ...body].join("\n") + "\n";
}

export type ExportSection = "overview" | "seo" | "content" | "ads" | "conversions" | "queries" | "pages";

export async function exportCsv(section: ExportSection, period: MarketingPeriod, credentialAccess?: SearchProviderCredentialAccess): Promise<{ csv: string; filename: string }> {
  const filename = `marketing-${section}-${period}-${new Date().toISOString().split("T")[0]}.csv`;

  switch (section) {
    case "overview": {
      const data = await getOverviewData(period, credentialAccess);
      const rows: Record<string, unknown>[] = [];
      // Traffic sources
      for (const ts of data.trafficSources) {
        rows.push({ section: "traffic", metric: ts.source, value: ts.visits, previous: ts.previousVisits, change_pct: ts.changePct });
      }
      // Conversions as separate section
      const conv = data.conversions;
      rows.push({ section: "conversion", metric: "phone_clicks", value: conv.phoneClicks.current, previous: conv.phoneClicks.previous, change_pct: conv.phoneClicks.changePct });
      rows.push({ section: "conversion", metric: "booking_attempts", value: conv.formSubmits.current, previous: conv.formSubmits.previous, change_pct: conv.formSubmits.changePct });
      rows.push({ section: "conversion", metric: "bookings_created", value: conv.bookingsCreated.current, previous: conv.bookingsCreated.previous, change_pct: conv.bookingsCreated.changePct });
      rows.push({ section: "conversion", metric: "payments_created", value: conv.paymentsCreated.current, previous: conv.paymentsCreated.previous, change_pct: conv.paymentsCreated.changePct });
      rows.push({ section: "conversion", metric: "payments_succeeded", value: conv.paymentsSucceeded.current, previous: conv.paymentsSucceeded.previous, change_pct: conv.paymentsSucceeded.changePct });
      return { csv: toCsv(rows, ["section", "metric", "value", "previous", "change_pct"]), filename };
    }

    case "queries": {
      const data = await getSeoData(period, undefined, credentialAccess);
      const rows = data.queries.map((q) => ({
        phrase: q.phrase,
        visits: q.visits,
        previous_visits: q.previousVisits,
        impressions: q.impressions,
        clicks: q.clicks,
        ctr: q.ctr,
        position: q.position,
      }));
      return { csv: toCsv(rows, ["phrase", "visits", "previous_visits", "impressions", "clicks", "ctr", "position"]), filename };
    }

    case "pages": {
      const data = await getSeoData(period, undefined, credentialAccess);
      const rows = data.pages.map((p) => ({
        url: p.url,
        type: p.type,
        visits: p.visits,
        previous_visits: p.previousVisits,
        change_pct: p.changePct,
        updated_at: p.updatedAt,
      }));
      return { csv: toCsv(rows, ["url", "type", "visits", "previous_visits", "change_pct", "updated_at"]), filename };
    }

    case "seo": {
      const data = await getSeoData(period, undefined, credentialAccess);
      const rows = data.issues.map((i) => ({
        url: i.url,
        title: i.title,
        severity: i.severity,
        impact: i.impact,
        recommendation: i.recommendation,
      }));
      return { csv: toCsv(rows, ["url", "title", "severity", "impact", "recommendation"]), filename };
    }

    case "content": {
      const data = await getContentData(period);
      const rows = data.articles.map((a) => ({
        slug: a.slug,
        title: a.title,
        status: a.status,
        visits: a.visits,
        published_at: a.publishedAt,
        updated_at: a.updatedAt,
      }));
      return { csv: toCsv(rows, ["slug", "title", "status", "visits", "published_at", "updated_at"]), filename };
    }

    case "ads": {
      const data = await getAdsData(period);
      const rows = data.campaigns.map((c) => ({
        id: c.id,
        name: c.name,
        cost: c.cost,
        impressions: c.impressions,
        clicks: c.clicks,
        ctr: c.ctr,
        cpc: c.cpc,
      }));
      return { csv: toCsv(rows, ["id", "name", "cost", "impressions", "clicks", "ctr", "cpc"]), filename };
    }

    case "conversions": {
      const data = await getConversionsData(period);
      const metrics = [
        { metric: "phone_clicks", current: data.conversions.phoneClicks.current, previous: data.conversions.phoneClicks.previous, change_pct: data.conversions.phoneClicks.changePct },
        { metric: "booking_attempts", current: data.conversions.formSubmits.current, previous: data.conversions.formSubmits.previous, change_pct: data.conversions.formSubmits.changePct },
        { metric: "bookings_created", current: data.conversions.bookingsCreated.current, previous: data.conversions.bookingsCreated.previous, change_pct: data.conversions.bookingsCreated.changePct },
        { metric: "payments_created", current: data.conversions.paymentsCreated.current, previous: data.conversions.paymentsCreated.previous, change_pct: data.conversions.paymentsCreated.changePct },
        { metric: "payments_succeeded", current: data.conversions.paymentsSucceeded.current, previous: data.conversions.paymentsSucceeded.previous, change_pct: data.conversions.paymentsSucceeded.changePct },
      ];
      const stored = [
        { metric: "stored_bookings", current: data.storedRecords.bookings, previous: "", change_pct: "" },
        { metric: "stored_paid", current: data.storedRecords.paid, previous: "", change_pct: "" },
        { metric: "stored_payment_states", current: data.storedRecords.paymentStates, previous: "", change_pct: "" },
      ];
      const attributionRows = data.attribution.rows.map((r) => ({
        metric: `attribution_${r.source}`,
        current: `bookings=${r.bookings}, paid=${r.paid}`,
        previous: "",
        change_pct: "",
        source: r.source,
        landing_page: r.landingPage,
      }));
      const rows = [...metrics, ...stored, ...attributionRows];
      return { csv: toCsv(rows, ["metric", "current", "previous", "change_pct", "source", "landing_page"]), filename };
    }
  }
}
