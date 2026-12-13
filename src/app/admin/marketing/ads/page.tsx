"use client"

import { useState } from "react"
import type { MarketingPeriod, AdsData } from "@/lib/marketing/types"
import { useApi } from "@/components/marketing/useApi"
import PeriodSelector from "@/components/marketing/PeriodSelector"
import SourceBar from "@/components/marketing/SourceBar"
import DataTable, { type Column } from "@/components/marketing/DataTable"
import RefreshButton from "@/components/marketing/RefreshButton"
import LoadingState from "@/components/marketing/LoadingState"
import ErrorState from "@/components/marketing/ErrorState"
import EmptyState from "@/components/marketing/EmptyState"
import CsvLink from "@/components/marketing/CsvLink"
import type { CampaignRow } from "@/lib/marketing/types"

export default function AdsPage() {
  const [period, setPeriod] = useState<MarketingPeriod>("30d")
  const { data, loading, error, refresh } = useApi<AdsData>("/api/marketing/ads", period)

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const { campaigns, totals, sources, message } = data

  const isNotConfigured = sources.some((s) => s.status === "not-configured")

  const columns: Column<CampaignRow>[] = [
    { key: "name", header: "Кампания", render: (r) => r.name },
    {
      key: "cost",
      header: "Расходы",
      render: (r) =>
        r.cost !== null ? `${r.cost.toLocaleString("ru")} ₽` : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "impressions",
      header: "Показы",
      render: (r) =>
        r.impressions !== null ? r.impressions.toLocaleString("ru") : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "clicks",
      header: "Клики",
      render: (r) =>
        r.clicks !== null ? r.clicks.toLocaleString("ru") : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "ctr",
      header: "CTR",
      render: (r) =>
        r.ctr !== null ? `${r.ctr.toFixed(2)}%` : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "cpc",
      header: "CPC",
      render: (r) =>
        r.cpc !== null ? `${r.cpc.toFixed(2)} ₽` : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "conversions",
      header: "Конверсии",
      render: (r) =>
        r.conversions !== null ? r.conversions.toLocaleString("ru") : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "cpa",
      header: "CPA",
      render: (r) =>
        r.cpa !== null ? `${r.cpa.toFixed(2)} ₽` : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
  ]

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Реклама</h1>
        <div className="flex items-center gap-3">
          <PeriodSelector value={period} onChange={setPeriod} />
          <RefreshButton loading={loading} onRefresh={refresh} />
          <CsvLink href={`/api/marketing/export?section=ads&period=${period}`} />
        </div>
      </div>

      <SourceBar sources={sources} />

      {isNotConfigured && message ? (
        <div className="py-8 text-center border-t border-sage">
          <div className="text-sm text-ink/60">{message}</div>
          <div className="text-xs text-ink/40 mt-2">
            Чтобы подключить рекламные кабинеты, перейдите в раздел Интеграции
          </div>
        </div>
      ) : campaigns && campaigns.length > 0 ? (
        <>
          {totals && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3 pb-2">
              <div>
                <div className="text-xs text-ink/50">Всего расходов</div>
                <div className="text-lg font-serif text-ink">
                  {totals.cost !== null ? `${totals.cost.toLocaleString("ru")} ₽` : "—"}
                </div>
              </div>
              <div>
                <div className="text-xs text-ink/50">Всего показов</div>
                <div className="text-lg font-serif text-ink">
                  {totals.impressions !== null ? totals.impressions.toLocaleString("ru") : "—"}
                </div>
              </div>
              <div>
                <div className="text-xs text-ink/50">Всего кликов</div>
                <div className="text-lg font-serif text-ink">
                  {totals.clicks !== null ? totals.clicks.toLocaleString("ru") : "—"}
                </div>
              </div>
              <div>
                <div className="text-xs text-ink/50">Всего конверсий</div>
                <div className="text-lg font-serif text-ink">
                  {totals.conversions !== null ? totals.conversions.toLocaleString("ru") : "—"}
                </div>
              </div>
            </div>
          )}
          <DataTable columns={columns} rows={campaigns} keyFn={(r) => r.id} />
        </>
      ) : (
        <EmptyState message="Нет данных по рекламным кампаниям за выбранный период" />
      )}
    </div>
  )
}
