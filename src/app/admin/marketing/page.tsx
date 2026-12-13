"use client"

import { useState } from "react"
import type { MarketingPeriod, OverviewData, Recommendation } from "@/lib/marketing/types"
import { useApi } from "@/components/marketing/useApi"
import PeriodSelector from "@/components/marketing/PeriodSelector"
import SourceBar from "@/components/marketing/SourceBar"
import MetricCard from "@/components/marketing/MetricCard"
import BarChart from "@/components/marketing/BarChart"
import DataTable from "@/components/marketing/DataTable"
import InsightCard from "@/components/marketing/InsightCard"
import RecommendationsBlock from "@/components/marketing/RecommendationsBlock"
import RefreshButton from "@/components/marketing/RefreshButton"
import LoadingState from "@/components/marketing/LoadingState"
import ErrorState from "@/components/marketing/ErrorState"
import CsvLink from "@/components/marketing/CsvLink"
import { cn } from "@/lib/utils"

export default function OverviewPage() {
  const [period, setPeriod] = useState<MarketingPeriod>("30d")
  const { data, loading, error, refresh } = useApi<OverviewData>("/api/marketing/overview", period)
  const rec = useApi<{ generatedAt: string; items: Recommendation[] }>("/api/marketing/recommendations")

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const { metrics, trafficSources, conversions, insights, sources, geo } = data

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Обзор маркетинга</h1>
        <div className="flex items-center gap-3">
          <PeriodSelector value={period} onChange={setPeriod} />
          <RefreshButton loading={loading} onRefresh={refresh} />
          <CsvLink href={`/api/marketing/export?section=overview&period=${period}`} />
        </div>
      </div>

      {/* Source status — the one expressive element */}
      <SourceBar sources={sources} />

      {/* Key metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-5">
        <MetricCard label="Визиты" {...metrics.visits} />
        <MetricCard label="Посетители" {...metrics.users} />
        <MetricCard label="Просмотры" {...metrics.pageviews} />
        <MetricCard label="Поисковые визиты" {...metrics.searchVisits} />
      </div>

      {/* Traffic by channel */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Трафик по каналам</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-5">
          <MetricCard label="Прямые заходы" {...metrics.directVisits} />
          <MetricCard label="Соцсети" {...metrics.socialVisits} />
          <MetricCard label="Реклама" {...metrics.adVisits} />
        </div>
      </section>

      {/* Traffic sources bar chart */}
      {trafficSources && trafficSources.length > 0 && (
        <section>
          <h2 className="font-serif text-lg text-pine mb-3">Источники трафика</h2>
          <BarChart
            bars={trafficSources.map((s) => ({
              label: s.source,
              value: s.visits,
            }))}
          />
          <div className="mt-3">
            <DataTable
              columns={[
                { key: "source", header: "Источник", render: (r) => r.source },
                {
                  key: "visits",
                  header: "Визиты",
                  render: (r) => r.visits.toLocaleString("ru"),
                  className: "text-right",
                },
                {
                  key: "change",
                  header: "Изменение",
                  render: (r) =>
                    r.changePct !== null ? (
                      <span className={r.changePct > 0 ? "text-spruce" : "text-red-600"}>
                        {r.changePct > 0 ? "+" : ""}
                        {r.changePct.toFixed(1)}%
                      </span>
                    ) : (
                      <span className="text-ink/30">—</span>
                    ),
                  className: "text-right",
                },
              ]}
              rows={trafficSources}
              keyFn={(r) => r.source}
            />
          </div>
        </section>
      )}

      {/* Conversions */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Конверсии</h2>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-x-6 gap-y-5">
          <MetricCard label="Звонки" {...conversions.phoneClicks} />
          <MetricCard label="Попытки записи" {...conversions.formSubmits} />
          <MetricCard label="Записи" {...conversions.bookingsCreated} />
          <MetricCard label="Оплаты создано" {...conversions.paymentsCreated} />
          <MetricCard label="Оплаты успешно" {...conversions.paymentsSucceeded} />
        </div>
      </section>

      {/* GEO summary */}
      {geo && (
        <section>
          <h2 className="font-serif text-lg text-pine mb-3">GEO</h2>
          <div className="text-xs text-ink/40 mb-2">Ручные проверки, не трафик</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3">
            <div>
              <div className="text-xs text-ink/50">Проверки</div>
              <div className="text-lg font-serif text-ink">{geo.checks}</div>
            </div>
            <div>
              <div className="text-xs text-ink/50">Запросы</div>
              <div className="text-lg font-serif text-ink">{geo.queries}</div>
            </div>
            <div>
              <div className="text-xs text-ink/50">Упоминания сайта</div>
              <div className="text-lg font-serif text-ink">
                {geo.siteMentionRate !== null ? `${(geo.siteMentionRate * 100).toFixed(0)}%` : "—"}
              </div>
            </div>
            <div>
              <div className="text-xs text-ink/50">Ссылки на сайт</div>
              <div className="text-lg font-serif text-ink">
                {geo.siteLinkRate !== null ? `${(geo.siteLinkRate * 100).toFixed(0)}%` : "—"}
              </div>
            </div>
          </div>
          <a
            href="/admin/marketing/geo"
            className="text-xs text-spruce hover:underline mt-2 inline-block"
          >
            Подробнее в GEO
          </a>
        </section>
      )}

      {/* Insights & Recommendations */}
      {insights && insights.length > 0 && <InsightCard insights={insights} />}
      {rec.data?.items && rec.data.items.length > 0 && (
        <RecommendationsBlock
          items={rec.data.items}
          generatedAt={rec.data.generatedAt}
          onStatusChange={async (id, status) => {
            const res = await fetch("/api/marketing/recommendations", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id, status }),
            })
            if (!res.ok) {
              const err = await res.json().catch(() => null)
              throw new Error(err?.error || `HTTP ${res.status}`)
            }
            rec.refresh()
          }}
        />
      )}
    </div>
  )
}
