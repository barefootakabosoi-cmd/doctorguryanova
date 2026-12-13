"use client"

import { useState } from "react"
import { useApi } from "@/components/marketing/useApi"
import RefreshButton from "@/components/marketing/RefreshButton"
import LoadingState from "@/components/marketing/LoadingState"
import ErrorState from "@/components/marketing/ErrorState"
import { cn } from "@/lib/utils"
import type { IntegrationsData } from "@/lib/marketing/types"

export default function SettingsPage() {
  const { data, loading, error, refresh } = useApi<IntegrationsData>(
    "/api/marketing/integrations"
  )

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const { integrations } = data

  const missing = integrations?.filter(
    (i) => i.status === "not-configured" || i.status === "error"
  )

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Настройки</h1>
        <RefreshButton loading={loading} onRefresh={refresh} />
      </div>

      {/* Credentials status */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Учётные записи</h2>
        {integrations && integrations.length > 0 ? (
          <div className="space-y-1">
            {integrations.map((int) => (
              <div
                key={int.id}
                className="border-t border-sage py-3 flex items-center justify-between gap-4"
              >
                <div className="text-sm text-ink">{int.label}</div>
                <span
                  className={cn(
                    "text-xs px-1.5 py-0.5",
                    int.status === "ok"
                      ? "bg-sage text-pine"
                      : int.status === "not-configured"
                        ? "bg-porcelain text-ink/40"
                        : "bg-amber-50 text-gold-dark"
                  )}
                >
                  {int.status === "ok"
                    ? "Подключено"
                    : int.status === "not-configured"
                      ? "Не настроено"
                      : int.status === "partial"
                        ? "Требует проверки"
                        : "Ошибка"}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-sm text-ink/40 py-4 border-t border-sage">
            Нет данных
          </div>
        )}
      </section>

      {/* Missing credentials */}
      {missing && missing.length > 0 && (
        <section>
          <h2 className="font-serif text-lg text-pine mb-3">Требуется настройка</h2>
          <div className="space-y-1">
            {missing.map((int) => (
              <div key={int.id} className="border-t border-sage py-3">
                <div className="text-sm text-ink">{int.label}</div>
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
            ))}
          </div>
        </section>
      )}

      {/* Info */}
      <section className="border-t border-sage pt-6">
        <p className="text-sm text-ink/50">
          Значения учётных данных и секретов не отображаются в интерфейсе. Для изменения
          обратитесь к администратору или настройте переменные окружения.
        </p>
      </section>
    </div>
  )
}
