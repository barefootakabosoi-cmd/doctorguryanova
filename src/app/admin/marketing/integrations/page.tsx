"use client"

import { useState } from "react"
import { useApi } from "@/components/marketing/useApi"
import RefreshButton from "@/components/marketing/RefreshButton"
import LoadingState from "@/components/marketing/LoadingState"
import ErrorState from "@/components/marketing/ErrorState"
import { cn } from "@/lib/utils"
import type { IntegrationsData } from "@/lib/marketing/types"

const statusDot: Record<string, string> = {
  ok: "bg-spruce",
  partial: "bg-gold-dark",
  empty: "bg-gold-dark",
  "not-configured": "bg-charcoal/30",
  error: "bg-red-600",
}

export default function IntegrationsPage() {
  const { data, loading, error, refresh } = useApi<IntegrationsData>(
    "/api/marketing/integrations"
  )

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const { integrations, generatedAt } = data

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Интеграции</h1>
        <RefreshButton loading={loading} onRefresh={refresh} />
      </div>

      {generatedAt && (
        <div className="text-xs text-ink/40">
          Проверено {new Date(generatedAt).toLocaleString("ru")}
        </div>
      )}

      {integrations && integrations.length > 0 ? (
        <div className="space-y-1">
          {integrations.map((int) => (
            <div
              key={int.id}
              className="border-t border-sage py-3 flex items-start justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink flex items-center gap-2">
                  <span
                    className={cn(
                      "inline-block w-1.5 h-1.5 rounded-full",
                      statusDot[int.status] || statusDot.error
                    )}
                  />
                  {int.label}
                </div>
                <div className="text-xs text-ink/50 mt-0.5">{int.message}</div>
                {int.capabilities && int.capabilities.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {int.capabilities.map((c) => (
                      <span
                        key={c}
                        className="text-xs px-1.5 py-0.5 bg-porcelain text-ink/50"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <span
                className={cn(
                  "text-xs px-1.5 py-0.5 shrink-0",
                  int.status === "ok"
                    ? "bg-sage text-pine"
                    : int.status === "not-configured"
                      ? "bg-porcelain text-ink/40"
                      : "bg-amber-50 text-gold-dark"
                )}
              >
                {int.status === "ok"
                  ? "Подключено"
                  : int.status === "partial"
                    ? "Требует проверки"
                    : int.status === "empty"
                      ? "Нет данных"
                      : int.status === "not-configured"
                        ? "Не настроено"
                        : "Ошибка"}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="py-8 text-center border-t border-sage">
          <div className="text-sm text-ink/50">Нет данных об интеграциях</div>
        </div>
      )}
    </div>
  )
}
