"use client"

import { useState } from "react"
import type { MarketingPeriod, SeoData, Recommendation } from "@/lib/marketing/types"
import { useApi } from "@/components/marketing/useApi"
import PeriodSelector from "@/components/marketing/PeriodSelector"
import SourceBar from "@/components/marketing/SourceBar"
import DataTable from "@/components/marketing/DataTable"
import RecommendationsBlock from "@/components/marketing/RecommendationsBlock"
import RefreshButton from "@/components/marketing/RefreshButton"
import LoadingState from "@/components/marketing/LoadingState"
import ErrorState from "@/components/marketing/ErrorState"
import EmptyState from "@/components/marketing/EmptyState"
import CsvLink from "@/components/marketing/CsvLink"
import { cn } from "@/lib/utils"

const severityColor: Record<string, string> = {
  critical: "text-red-600",
  high: "text-red-500",
  medium: "text-gold-dark",
  low: "text-ink/50",
}

const statusBadge: Record<string, string> = {
  "new": "bg-sage text-pine",
  "in-progress": "bg-amber-50 text-gold-dark",
  "done": "bg-emerald-50 text-spruce",
  "dismissed": "bg-porcelain text-ink/40",
}

export default function SeoPage() {
  const [period, setPeriod] = useState<MarketingPeriod>("30d")
  const { data, loading, error, refresh } = useApi<SeoData>("/api/marketing/seo", period)

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const { issues, recommendations, sources } = data

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">SEO</h1>
        <div className="flex items-center gap-3">
          <PeriodSelector value={period} onChange={setPeriod} />
          <RefreshButton loading={loading} onRefresh={refresh} />
          <CsvLink href={`/api/marketing/export?section=seo&period=${period}`} />
        </div>
      </div>

      <SourceBar sources={sources} />

      {/* Issues */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Проблемы</h2>
        {issues && issues.length > 0 ? (
          <div className="space-y-2">
            {issues.map((issue) => (
              <div key={issue.id} className="border-t border-sage pt-2 pb-1">
                <div className="flex items-start gap-3">
                  <span className={cn("text-xs font-medium shrink-0 mt-0.5", severityColor[issue.severity])}>
                    {issue.severity === "critical" ? "Критично" : issue.severity === "high" ? "Высокий" : issue.severity === "medium" ? "Средний" : "Низкий"}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink">{issue.title}</div>
                    <div className="text-xs text-ink/60 mt-0.5">{issue.description}</div>
                    <div className="text-xs text-ink/40 mt-0.5">{issue.impact}</div>
                    {issue.recommendation && (
                      <div className="text-xs text-spruce mt-0.5">Рекомендация: {issue.recommendation}</div>
                    )}
                    {issue.url && (
                      <a href={issue.url} className="text-xs text-spruce hover:underline mt-1 inline-block break-all">
                        {issue.url}
                      </a>
                    )}
                  </div>
                  <span className={cn("text-xs px-1.5 py-0.5 shrink-0", statusBadge[issue.status])}>
                    {issue.status === "new" ? "Новое" : issue.status === "in-progress" ? "В работе" : issue.status === "done" ? "Готово" : "Отложено"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState message="Проблем не найдено" />
        )}
      </section>

      {/* Recommendations */}
      {recommendations && recommendations.length > 0 && (
        <RecommendationsBlock
          items={recommendations}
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
            refresh()
          }}
        />
      )}
    </div>
  )
}
