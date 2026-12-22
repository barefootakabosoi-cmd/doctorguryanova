"use client"

import { useState } from "react"
import type { MarketingPeriod, StoredConversionData } from "@/lib/marketing/types"
import { useApi } from "@/components/marketing/useApi"
import PeriodSelector from "@/components/marketing/PeriodSelector"
import SourceBar from "@/components/marketing/SourceBar"
import MetricCard from "@/components/marketing/MetricCard"
import DataTable, { type Column } from "@/components/marketing/DataTable"
import RefreshButton from "@/components/marketing/RefreshButton"
import LoadingState from "@/components/marketing/LoadingState"
import ErrorState from "@/components/marketing/ErrorState"
import EmptyState from "@/components/marketing/EmptyState"
import CsvLink from "@/components/marketing/CsvLink"

export default function ConversionsPage() {
  const [period, setPeriod] = useState<MarketingPeriod>("30d")
  const { data, loading, error, refresh } = useApi<StoredConversionData>(
    "/api/marketing/conversions",
    period
  )

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const { conversions, storedRecords, funnel, attribution, sources, notes } = data

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Обращения и конверсии</h1>
        <div className="flex items-center gap-3">
          <PeriodSelector value={period} onChange={setPeriod} />
          <RefreshButton loading={loading} onRefresh={refresh} />
          <CsvLink href={`/api/marketing/export?section=conversions&period=${period}`} />
        </div>
      </div>

      <SourceBar sources={sources} />

      {/* Conversion metrics from tracked events */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">События</h2>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-x-6 gap-y-5">
          <MetricCard label="Звонки" {...conversions.phoneClicks} />
          <MetricCard label="Попытки записи" {...conversions.formSubmits} />
          <MetricCard label="Записи на приём" {...conversions.bookingsCreated} />
          <MetricCard label="Оплаты (создано)" {...conversions.paymentsCreated} />
          <MetricCard label="Оплаты (успешно)" {...conversions.paymentsSucceeded} />
        </div>
      </section>

      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Воронка CRM за выбранный период</h2>
        <p className="text-xs text-ink/50 mb-3">
          Статусы обработки обновляются администратором в разделе «Обращения». Выручка считается по сумме заказа в RUB за вычетом возвратов; если платёжные данные неполны, показывается «—».
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-4">
          {[
            ["Обращения", funnel.requestsCreated],
            ["Бронирования", funnel.bookingsCreated],
            ["Связались", funnel.contacted],
            ["Подтверждены", funnel.confirmed],
            ["Консультации проведены", funnel.consultationsCompleted],
            ["Неявки", funnel.noShows],
            ["Отменены", funnel.cancelled],
            ["Успешные оплаты", funnel.paymentsSucceeded],
            ["Возвраты", funnel.refunds],
            ["Чистая выручка, ₽", funnel.revenueRub],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <div className="text-xs text-ink/50">{label}</div>
              <div className="text-lg font-serif text-ink tabular-nums">
                {value === null ? "—" : Number(value).toLocaleString("ru-RU", {
                  maximumFractionDigits: 2,
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Stored records from Redis — текущие записи, без фильтрации по периоду */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Сохранённые записи Redis</h2>
        <p className="text-xs text-ink/50 mb-3">Текущие Redis-записи, без фильтрации по выбранному периоду; успешные оплаты ограничены сроком хранения (до 90 дней после webhook)</p>
        <div className="grid grid-cols-3 gap-x-6 gap-y-3">
          <div>
            <div className="text-xs text-ink/50">Бронирования</div>
            <div className="text-lg font-serif text-ink">
              {storedRecords.bookings !== null
                ? storedRecords.bookings.toLocaleString("ru")
                : "—"}
            </div>
          </div>
          <div>
            <div className="text-xs text-ink/50">Оплачено (подтверждённые)</div>
            <div className="text-lg font-serif text-ink">
              {storedRecords.paid !== null ? storedRecords.paid.toLocaleString("ru") : "—"}
            </div>
          </div>
          <div>
            <div className="text-xs text-ink/50">Статусы оплат (всего)</div>
            <div className="text-lg font-serif text-ink">
              {storedRecords.paymentStates !== null
                ? storedRecords.paymentStates.toLocaleString("ru")
                : "—"}
            </div>
          </div>
        </div>
      </section>

      {/* Attribution — периодная UTM-атрибуция каналов */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Атрибуция каналов</h2>
        <p className="text-xs text-ink/50 mb-3">
          Заявки, бронирования и оплаты сгруппированы по utm_source за выбранный период (Europe/Moscow).
          Заявки без созданного бронирования показаны отдельно. Чистая выручка учитывает успешные оплаты и возвраты по bookingId.
        </p>
        {attribution.configured ? (
          attribution.rows.length > 0 ? (
            <DataTable
              columns={[
                { key: "source", header: "Источник", render: (r) => r.source },
                {
                  key: "landing",
                  header: "Целевая страница",
                  render: (r) =>
                    r.landingPage ? (
                      <a href={r.landingPage} className="text-xs text-spruce hover:underline break-all">
                        {r.landingPage}
                      </a>
                    ) : (
                      <span className="text-ink/30">—</span>
                    ),
                },
                {
                  key: "requests",
                  header: "Заявки",
                  render: (r) => r.requests.toLocaleString("ru"),
                  className: "text-right tabular-nums",
                },
                {
                  key: "bookings",
                  header: "Бронирования",
                  render: (r) => r.bookings.toLocaleString("ru"),
                  className: "text-right tabular-nums",
                },
                {
                  key: "paid",
                  header: "Оплачено",
                  render: (r) => r.paid.toLocaleString("ru"),
                  className: "text-right tabular-nums",
                },
                {
                  key: "revenue",
                  header: "Чистая выручка, ₽",
                  render: (r) => r.revenueRub === null ? "—" : r.revenueRub.toLocaleString("ru-RU", { maximumFractionDigits: 2 }),
                  className: "text-right tabular-nums",
                },
              ]}
              rows={attribution.rows}
              keyFn={(r) => r.source + r.landingPage}
            />
          ) : (
            <EmptyState message="Нет данных по атрибуции за выбранный период" />
          )
        ) : (
          <div className="text-sm text-ink/50 border-t border-sage py-4">
            {attribution.message ||
              "Атрибуция не настроена — данные о том, какие каналы приводят к записям и оплатам, недоступны."}
          </div>
        )}
      </section>

      {/* Notes */}
      {notes && notes.length > 0 && (
        <section>
          <h2 className="font-serif text-lg text-pine mb-3">Примечания</h2>
          <ul className="space-y-1">
            {notes.map((n, i) => (
              <li key={i} className="text-sm text-ink/60 border-l-2 border-sage pl-3">
                {n}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
