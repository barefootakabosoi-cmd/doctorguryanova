"use client"
import Link from "next/link";

import { useSearchParams } from "next/navigation"
import { Suspense, useState, useEffect, useRef } from "react"

function SuccessContent() {
  const searchParams = useSearchParams()
  const bookingId = searchParams.get("bookingId")
  const accessToken = searchParams.get("accessToken") || ""
  const paidSentRef = useRef(false)
  const [jitsiLink, setJitsiLink] = useState<string | null>(null)
  const [status, setStatus] = useState<"loading" | "pending" | "paid" | "cancelled" | "refunded" | "timeout">("loading")

  useEffect(() => {
    if (!bookingId || !accessToken) {
      setStatus("timeout")
      return
    }

    let attempts = 0
    const maxAttempts = 20
    let cancelled = false

    const checkStatus = async () => {
      if (cancelled) return true
      try {
        const params = new URLSearchParams({ bookingId, accessToken })
        const res = await fetch(`/api/payment/status?${params.toString()}`)
        const data = await res.json()

        if (data.status === "paid" && data.jitsiLink) {
          if (!cancelled) {
            setJitsiLink(data.jitsiLink)
            setStatus("paid")
            if (!paidSentRef.current) {
              paidSentRef.current = true;
              const { sendMetrikaGoalOnce } = await import("@/lib/metrika-goals");
              paidSentRef.current = sendMetrikaGoalOnce("payment_succeeded", bookingId);
            }
          }
          return true
        }

        if (data.status === "cancelled") {
          if (!cancelled) setStatus("cancelled")
          return true
        }

        if (data.status === "refunded") {
          if (!cancelled) setStatus("refunded")
          return true
        }
      } catch (e) {
        console.error("Status check failed", e)
      }

      attempts++
      if (attempts >= maxAttempts) {
        if (!cancelled) setStatus("timeout")
        return true
      }

      return false
    }

    const interval = setInterval(async () => {
      const done = await checkStatus()
      if (done) clearInterval(interval)
    }, 3000)

    checkStatus().then(done => {
      if (done) clearInterval(interval)
    })

    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [bookingId, accessToken])

  return (
    <main className="flex min-h-screen items-center justify-center bg-porcelain px-6">
      <div className="w-full max-w-md border border-pine/10 bg-white p-10 text-center shadow-sm">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-sage">
          {status === "paid" ? (
            <svg className="h-8 w-8 text-spruce" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          ) : (
            <svg className="h-8 w-8 text-ink/40 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          )}
        </div>

        {status === "paid" && (
          <>
            <h1 className="font-serif text-2xl text-pine">Оплата подтверждена!</h1>
            <p className="mt-2 text-ink/65">Запись создана. Ссылка доступна на этой странице и отправляется на email.</p>
            {bookingId && <p className="mt-4 font-mono text-xs text-ink/40">ID брони: {bookingId}</p>}
          </>
        )}

        {status === "cancelled" && (
          <>
            <h1 className="font-serif text-2xl text-pine">Платёж отменён</h1>
            <p className="mt-2 text-ink/65">
              Платёж был отменён. Если вы считаете, что это ошибка, попробуйте создать новую запись или напишите нам в Telegram <a href="https://t.me/Docguryanovabot" className="text-spruce hover:underline">@Docguryanovabot</a>.
            </p>
          </>
        )}

        {status === "refunded" && (
          <>
            <h1 className="font-serif text-2xl text-pine">Возврат выполнен</h1>
            <p className="mt-2 text-ink/65">По этой записи подтверждён возврат. Для новой консультации создайте отдельную запись.</p>
          </>
        )}

        {(status === "loading" || status === "pending") && (
          <>
            <h1 className="font-serif text-2xl text-pine">Обработка платежа...</h1>
            <p className="mt-2 text-ink/65">Мы ожидаем подтверждения оплаты. Это может занять до минуты.</p>
          </>
        )}

        {status === "timeout" && (
          <>
            <h1 className="font-serif text-2xl text-pine">Платёж обрабатывается</h1>
            <p className="mt-2 text-ink/65">
              Если вы оплатили консультацию, ссылка придёт на вашу почту в ближайшее время.
              Если возникли вопросы, напишите нам в Telegram <a href="https://t.me/Docguryanovabot" className="text-spruce hover:underline">@Docguryanovabot</a>.
            </p>
          </>
        )}

        {jitsiLink && (
          <div className="mt-6 rounded-sm border border-sage bg-sage/30 p-5 text-left text-sm">
            <p className="font-medium text-pine">🔗 Ссылка на консультацию:</p>
            <a
              href={jitsiLink}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 block bg-spruce px-6 py-3 text-center font-semibold text-white transition-all hover:bg-pine"
            >
              Присоединиться к консультации
            </a>
            <p className="mt-2 text-xs text-ink/50">Откройте за 5 минут до начала. Разрешите доступ к камере и микрофону.</p>
          </div>
        )}

        <Link href="/" className="mt-6 inline-block bg-pine px-7 py-3 text-sm font-semibold text-white transition-all hover:bg-spruce">
          Вернуться на сайт
        </Link>
      </div>
    </main>
  )
}

export default function SuccessPage() {
  return (
    <Suspense fallback={
      <main className="flex min-h-screen items-center justify-center">
        <div className="text-ink/40">Загрузка...</div>
      </main>
    }>
      <SuccessContent />
    </Suspense>
  )
}
