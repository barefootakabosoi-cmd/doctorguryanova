"use client"

import { useState, useEffect } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { sendMetrikaGoal } from "@/lib/metrika-goals"
import { buildAttributionPayload, clearAttribution } from "@/lib/attribution"
import { getMoscowDateString } from "@/lib/schedule"
import { SERVICES } from "@/lib/services"


const bookingSchema = z.object({
  direction: z.string().min(1, "Выберите направление"),
  date: z.string().min(1, "Выберите дату"),
  time: z.string().min(1, "Выберите время"),
  symptoms: z.string().optional(),
  name: z.string().min(2, "Введите имя (минимум 2 символа)"),
  phone: z.string().min(10, "Введите телефон").refine((val) => {
    const digits = val.replace(/\D/g, "")
    return digits.length >= 10
  }, "Введите корректный номер телефона"),
  email: z.string().min(1, "Введите email для подтверждения").email("Введите корректный email"),
  consent: z.boolean().refine((val) => val === true, {
    message: "Необходимо согласие на обработку персональных данных",
  }),
})

type BookingFormData = z.infer<typeof bookingSchema>
type PendingPayment = { bookingId: string; accessToken: string; serviceId: string; email: string }

const prices: Record<string, number> = Object.fromEntries(SERVICES.map((service) => [service.id, service.price]))

const directionNames: Record<string, string> = Object.fromEntries(SERVICES.map((service) => [service.id, service.name]))

export default function BookingForm() {
  const [step, setStep] = useState(1)
  const [price, setPrice] = useState("")
  const [loading, setLoading] = useState(false)
  const [serverError, setServerError] = useState("")
  const [availableSlots, setAvailableSlots] = useState<string[]>([])
  const [slotsError, setSlotsError] = useState(false)
  const [requestSent, setRequestSent] = useState(false)
  const [pendingPayment, setPendingPayment] = useState<PendingPayment | null>(null)
  const [today, setToday] = useState("")


  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
    reset: resetForm,
  } = useForm<BookingFormData>({
    resolver: zodResolver(bookingSchema),
    defaultValues: {
      date: "",
      consent: false,
    },
  })


  const direction = watch("direction")
  const date = watch("date")
  const time = watch("time")
  const name = watch("name")
  const phone = watch("phone")

  useEffect(() => {
    setToday(getMoscowDateString(new Date()));
  }, []);

  useEffect(() => {
    if (!date) return
    setSlotsError(false)
    setAvailableSlots([])
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    fetch(`/api/booking/slots?date=${date}`, { signal: controller.signal })
      .then(r => {
        if (!r.ok) {
          setSlotsError(true)
          setAvailableSlots([])
          return null
        }
        return r.json()
      })
      .then(data => {
        if (data) setAvailableSlots(data.slots || [])
      })
      .catch(() => {
        setSlotsError(true)
        setAvailableSlots([])
      })
      .finally(() => clearTimeout(timeout))
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [date])


  const handleDirectionChange = (v: string) => {
    setValue("direction", v)
    if (prices[v]) setPrice(prices[v].toLocaleString("ru-RU") + " ₽")
    else setPrice("")
  }

  const canProceed = direction && date && time

  const startPayment = async (payment: PendingPayment) => {
    const response = await fetch("/api/payment/create/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serviceId: payment.serviceId,
        returnUrl: `${window.location.origin}/payment/success?bookingId=${payment.bookingId}&accessToken=${payment.accessToken}`,
        bookingId: payment.bookingId,
        email: payment.email,
        accessToken: payment.accessToken,
      }),
    })
    const paymentData = await response.json()
    if (!response.ok || !paymentData.paymentUrl) {
      throw new Error(paymentData.error || "Ошибка при создании платежа. Повторите попытку для этой же записи.")
    }
    window.location.href = paymentData.paymentUrl
  }

  const onSubmit = async (data: BookingFormData) => {
    setLoading(true)
    setServerError("")
    setRequestSent(false)

    if (pendingPayment) {
      try {
        await startPayment(pendingPayment)
      } catch (cause) {
        setServerError(cause instanceof Error ? cause.message : "Ошибка при создании платежа. Повторите попытку.")
        setLoading(false)
      }
      return
    }
    
    // Событие: попытка бронирования после прохождения клиентской валидации
    sendMetrikaGoal("booking_attempt");

    // Добавляем UTM-атрибуцию к payload
    const attribution = buildAttributionPayload();
    const payload = { ...data, ...(Object.keys(attribution).length > 0 ? { attribution } : {}) };

    try {
      const bookingRes = await fetch("/api/booking/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (!bookingRes.ok) {
        const err = await bookingRes.json()
        setServerError(err.error || "Ошибка при создании записи")
        if (bookingRes.status === 409) {
          setStep(1)
        }
        setLoading(false)
        return
      }

      const bookingData = await bookingRes.json()

      if (bookingData.requestOnly) {
        sendMetrikaGoal("booking_created");
        clearAttribution();
        setRequestSent(true)
        setLoading(false)
        return
      }

      if (!bookingData.id || !bookingData.accessToken) {
        throw new Error("Сервер не вернул данные записи. Попробуйте позже.")
      }
      const bookingId = bookingData.id
      const accessToken = bookingData.accessToken
      const payment = { bookingId, accessToken, serviceId: data.direction, email: data.email }
      setPendingPayment(payment)

      // Событие: запись успешно создана (только после успешного ответа сервера)
      sendMetrikaGoal("booking_created");
      clearAttribution();

      await startPayment(payment)
    } catch (cause) {
      setServerError(cause instanceof Error ? cause.message : "Произошла ошибка. Попробуйте позже.")
      setLoading(false)
    }
  }

  const reset = () => {
    resetForm()
    setStep(1)
    setPrice("")
    setServerError("")
    setRequestSent(false)
    setPendingPayment(null)
  }

  return (
    <section id="booking" className="mx-auto max-w-4xl scroll-mt-24 px-6 py-20">
      <div className="overflow-hidden border border-pine/15 bg-white shadow-[0_24px_70px_rgba(23,63,58,0.10)]">
        <div className="border-l-8 border-gold bg-pine p-8 text-white sm:p-10">
          <p className="mb-2 text-sm font-semibold text-gold-light">Запись на приём</p>
          <h2 className="font-serif text-3xl">Запишитесь на онлайн-консультацию</h2>
          <p className="mt-2 text-sm text-white/65">Подтверждение и ссылку на консультацию отправим на email</p>
        </div>

        <div className="p-8 sm:p-10">
          {requestSent && (
            <div className="text-center py-8">
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-amber-100">
                <svg className="h-8 w-8 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <h3 className="text-xl font-semibold text-charcoal mb-2">Заявка отправлена</h3>
              <p className="text-charcoal/60 max-w-md mx-auto mb-6">
                Это не подтверждённая запись. Врач свяжется с вами для согласования даты и времени.
              </p>
              <button
                onClick={reset}
                className="bg-charcoal text-cream px-8 py-3 rounded-xl font-semibold text-sm hover:bg-charcoal/80 transition-all duration-300"
              >
                Отправить ещё заявку
              </button>
            </div>
          )}

          {!requestSent && step === 1 && (
            <div className="space-y-6">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-3">Направление</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {Object.entries(directionNames).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleDirectionChange(key)}
                      className={`p-4 rounded-xl border-2 text-left transition-all duration-200 ${
                        direction === key
                          ? "border-gold bg-gold/10 shadow-sm"
                          : "border-charcoal/10 hover:border-charcoal/30 bg-white"
                      }`}
                    >
                      <span className="text-sm font-medium text-charcoal">{label}</span>
                      {prices[key] && (
                        <span className="block text-xs text-charcoal/50 mt-1">
                          от {prices[key].toLocaleString("ru-RU")} ₽
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                {errors.direction && <p className="text-red-500 text-xs mt-1">{errors.direction.message}</p>}
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Дата</label>
                <input
                  type="date"
                  {...register("date")}
                  min={today}
                  className="w-full px-4 py-3 rounded-xl border border-charcoal/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm"
                />
                {errors.date && <p className="text-red-500 text-xs mt-1">{errors.date.message}</p>}
              </div>

              {date && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Время</label>
                  {slotsError ? (
                    <div className="rounded-xl bg-red-50 border border-red-100 p-4 text-sm text-red-700">
                      Ошибка связи с сервером. Проверьте подключение к интернету и попробуйте снова.
                    </div>
                  ) : availableSlots.length === 0 ? (
                    <div className="rounded-xl bg-amber-50 border border-amber-100 p-4 text-sm text-amber-700">
                      На выбранную дату приём не ведётся. Пожалуйста, выберите другую дату.
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {availableSlots.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setValue("time", t)}
                          className={`p-3 rounded-xl border-2 text-sm font-medium transition-all duration-200 ${
                            time === t
                              ? "border-gold bg-gold/10 text-charcoal shadow-sm"
                              : "border-charcoal/10 hover:border-charcoal/30 text-charcoal/70"
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                  {errors.time && <p className="text-red-500 text-xs mt-1">{errors.time.message}</p>}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Симптомы и вопросы</label>
                <textarea
                  {...register("symptoms")}
                  className="w-full px-4 py-3 rounded-xl border border-charcoal/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm min-h-[100px]"
                  placeholder="Опишите, что вас беспокоит (необязательно)"
                />
              </div>

              <div className="flex items-center justify-end pt-4">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={!canProceed}
                  className={`px-8 py-3 rounded-xl font-semibold text-sm transition-all duration-300 ${
                    canProceed
                      ? "bg-charcoal text-cream hover:bg-charcoal/80 shadow-lg shadow-slate-900/10 active:scale-[0.98]"
                      : "bg-slate-100 text-charcoal/40 cursor-not-allowed"
                  }`}
                >
                  Продолжить
                </button>
              </div>
            </div>
          )}

          {!requestSent && step === 2 && (
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Имя</label>
                  <input
                    type="text"
                    {...register("name")}
                    className="w-full px-4 py-3 rounded-xl border border-charcoal/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm"
                    placeholder="Имя"
                  />
                  {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Телефон</label>
                  <input
                    type="tel"
                    {...register("phone")}
                    className="w-full px-4 py-3 rounded-xl border border-charcoal/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm"
                    placeholder="+7 (999) 000-00-00"
                  />
                  {errors.phone && <p className="text-red-500 text-xs mt-1">{errors.phone.message}</p>}
                </div>
              </div>
              <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Email для подтверждения и ссылки</label>
                <input
                  type="email"
                    required
                  {...register("email")}
                  className="w-full px-4 py-3 rounded-xl border border-charcoal/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm"
                  placeholder="email@example.com"
                />
                {errors.email && <p className="text-red-500 text-xs mt-1">{errors.email.message}</p>}
              </div>

              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  id="consent"
                  {...register("consent")}
                  className="mt-1 w-4 h-4 rounded border-slate-300 text-gold focus:ring-teal-500"
                />
                <label htmlFor="consent" className="text-sm text-charcoal/60 leading-relaxed">
                  Я согласен на обработку персональных данных в соответствии с{" "}
                  <a href="/privacy/" className="text-gold hover:underline" target="_blank">
                    политикой конфиденциальности
                  </a>
                </label>
              </div>
              {errors.consent && <p className="text-red-500 text-xs mt-1">{errors.consent.message}</p>}

              <div className="bg-amber-50 rounded-xl p-4 border border-amber-100">
                <p className="text-sm text-amber-800">
                  После создания записи вы будете перенаправлены на защищённую страницу ЮKassa.
                  Запись подтверждается только после успешной оплаты.
                </p>
              </div>

              {serverError && (
                <div className="bg-red-50 rounded-xl p-4 border border-red-100">
                  <p className="text-sm text-red-700">{serverError}</p>
                </div>
              )}

              <div className="flex items-center justify-between pt-4">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-charcoal/50 hover:text-slate-800 font-medium text-sm transition-colors duration-300"
                >
                  ← Назад
                </button>
                <button
                  type="submit"
                  disabled={loading || !name || !phone}
                  className="bg-charcoal text-cream px-8 py-3 rounded-xl font-semibold text-sm hover:bg-charcoal/80 transition-all duration-300 shadow-lg shadow-slate-900/10 active:scale-[0.98] disabled:opacity-50"
                >
                  {loading ? (pendingPayment ? "Переходим к оплате..." : "Создаём запись...") : (pendingPayment ? "Повторить оплату" : "Перейти к оплате")}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  )
}
