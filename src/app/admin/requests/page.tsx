"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { BookingRequestRecord, PaymentStatus, RequestStatus } from "@/lib/request-store";

const statusLabels: Record<RequestStatus, string> = {
  new: "Новая",
  contacted: "Связались",
  confirmed: "Подтверждена / назначена",
  completed: "Консультация проведена",
  no_show: "Неявка",
  cancelled: "Отменена",
};

const serviceLabels: Record<string, string> = {
  nevro: "Консультация невролога",
  reflex: "Рефлексотерапия",
  integrative: "Интегративная и превентивная медицина",
  nutritio: "Нутрициология",
  complex: "Комплексная консультация",
};

const paymentLabels: Record<PaymentStatus, string> = {
  not_required: "Без онлайн-оплаты",
  pending: "Ожидает оплаты",
  paid: "Оплачено",
  cancelled: "Оплата отменена",
  refunded: "Возврат выполнен",
};

const paymentEventLabels: Record<string, string> = {
  "payment.created": "Платёж создан",
  "payment.succeeded": "Оплата подтверждена",
  "payment.canceled": "Платёж отменён",
  "refund.succeeded": "Возврат подтверждён",
};

function QuestionnaireBlock({ item }: { item: BookingRequestRecord }) {
  const fields: { label: string; value?: string | null }[] = [
    { label: "Причина обращения", value: item.reason },
    { label: "Основные жалобы", value: item.complaints },
    { label: "Продолжительность симптомов", value: item.duration },
    { label: "Имеющиеся диагнозы", value: item.diagnoses },
    { label: "Принимаемые препараты", value: item.medications },
    { label: "Проведённые обследования", value: item.examinations },
    { label: "Дополнительные сведения", value: item.additional },
  ];
  const hasData = fields.some((f) => f.value);
  if (!hasData) return null;
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-medium text-pine">Анкета пациента</summary>
      <div className="mt-3 space-y-2 border-l-2 border-sage pl-4">
        {fields.filter((f) => f.value).map((f) => (
          <div key={f.label}>
            <p className="text-xs font-medium text-ink/55">{f.label}</p>
            <p className="whitespace-pre-wrap text-sm leading-6 text-ink/70">{f.value}</p>
          </div>
        ))}
      </div>
    </details>
  );
}

export default function RequestsPage() {
  const [requests, setRequests] = useState<BookingRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/requests", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось загрузить обращения");
      setRequests(data.requests);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось загрузить обращения");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function updateStatus(id: string, status: RequestStatus) {
    setSavingId(id);
    setError("");
    try {
      const response = await fetch("/api/admin/requests", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось сохранить статус");
      setRequests((current) => current.map((item) => item.id === id ? data.request : item));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить статус");
    } finally {
      setSavingId("");
    }
  }

  return (
    <main className="min-h-screen bg-cream px-4 py-8 text-ink sm:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sage pb-6">
          <div>
            <h1 className="font-serif text-3xl text-pine">Обращения с сайта</h1>
            <p className="mt-2 text-sm text-ink/60">Заявки и онлайн-записи с анкетой пациента и статусом оплаты.</p>
          </div>
          <nav className="flex flex-wrap gap-4 text-sm" aria-label="Административные разделы">
            <Link className="text-pine underline" href="/admin">Все разделы</Link>
            <Link className="text-pine underline" href="/admin/schedule">Расписание</Link>
            <Link className="text-pine underline" href="/admin/content">Материалы</Link>
            <Link className="text-pine underline" href="/admin/marketing">Маркетинг</Link>
          </nav>
        </div>

        {error && <div role="alert" className="mt-6 border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
        {loading ? (
          <p className="py-16 text-center text-ink/60">Загрузка обращений…</p>
        ) : requests.length === 0 ? (
          <div className="py-16 text-center">
            <h2 className="font-serif text-2xl text-pine">Обращений пока нет</h2>
            <p className="mt-3 text-sm text-ink/60">Новые заявки и записи появятся здесь автоматически.</p>
          </div>
        ) : (
          <div className="mt-8 space-y-4">
            {requests.map((item) => (
              <article key={item.id} className="border border-sage bg-white p-5 sm:p-6">
                <div className="grid gap-5 md:grid-cols-[1fr_auto]">
                  <div>
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      <h2 className="text-lg font-semibold text-pine">{item.name}</h2>
                      <span className="text-sm text-ink/55">{serviceLabels[item.serviceId] || item.serviceId}</span>
                    </div>
                    <p className="mt-2 text-sm">{item.kind === "booking" ? "Время записи" : "Желаемое время"}: <strong>{item.date}, {item.time} (Москва)</strong></p>
                    <p className="mt-2 text-sm">Оплата: <strong>{paymentLabels[item.paymentStatus || "not_required"]}</strong>{item.paymentUpdatedAt ? ` · ${new Date(item.paymentUpdatedAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}` : ""}</p>
                    {item.kind === "booking" && item.paymentEvents && item.paymentEvents.length > 0 && (
                      <details className="mt-3 text-sm">
                        <summary className="cursor-pointer text-pine">История платежа</summary>
                        <ul className="mt-2 space-y-1 text-ink/60">
                          {item.paymentEvents.map((event, index) => (
                            <li key={`${event.type}-${event.paymentId}-${event.timestamp}-${index}`}>
                              {paymentEventLabels[event.type]} · {event.amount} {event.currency} · {new Date(event.timestamp).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                      <a className="text-pine underline" href={`tel:${item.phone}`}>{item.phone}</a>
                      <a className="text-pine underline" href={`mailto:${item.email}`}>{item.email}</a>
                    </div>

                    {/* Анкета пациента */}
                    <QuestionnaireBlock item={item} />

                    <p className="mt-4 text-xs text-ink/45">Создана: {new Date(item.createdAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} · {item.id}</p>
                    {item.statusHistory && item.statusHistory.length > 1 && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs text-pine">История статусов</summary>
                        <ol className="mt-2 space-y-1 text-xs text-ink/50">
                          {item.statusHistory.map((event, index) => (
                            <li key={`${event.timestamp}-${index}`}>
                              {statusLabels[event.status]} · {new Date(event.timestamp).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </div>
                  <label className="text-sm font-medium text-pine">
                    Статус обработки
                    <select
                      className="mt-2 block w-full min-w-44 border border-sage bg-cream px-3 py-2"
                      value={item.status}
                      disabled={savingId === item.id}
                      onChange={(event) => void updateStatus(item.id, event.target.value as RequestStatus)}
                    >
                      {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                </div>
                {item.kind === "booking" && <p className="mt-4 text-xs text-ink/45">Изменение статуса обработки не создаёт возврат. Возврат выполняется через YooKassa и отображается здесь после webhook.</p>}
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
