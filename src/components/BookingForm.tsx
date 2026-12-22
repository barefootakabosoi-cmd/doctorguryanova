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
  // Анкета
  reason: z.string().min(1, "Укажите причину обращения"),
  complaints: z.string().min(1, "Опишите основные жалобы"),
  duration: z.string().optional(),
  diagnoses: z.string().optional(),
  medications: z.string().optional(),
  examinations: z.string().optional(),
  additional: z.string().optional(),
  // Контактные данные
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
    setToday(getMoscowDateString(new Date()))
  }, [])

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

    sendMetrikaGoal("bookingAttempt")

    try {
      const attribution = buildAttributionPayload()
      const response = await fetch("/api/booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, attribution, website: "" }),
      })

      const result = await response.json()

      if (!response.ok) {
        setServerError(result.error || "Произошла ошибка при создании записи. Пожалуйста, попробуйте ещё раз.")
        setLoading(false)
        return
      }

      clearAttribution()

      if (result.requestOnly) {
        setRequestSent(true)
        sendMetrikaGoal("bookingCreated")
        setLoading(false)
        return
      }

      setPendingPayment({ bookingId: result.id, accessToken: result.accessToken, serviceId: data.direction, email: data.email })
      sendMetrikaGoal("bookingCreated")

      try {
        await startPayment({ bookingId: result.id, accessToken: result.accessToken, serviceId: data.direction, email: data.email })
      } catch (cause) {
        setServerError(cause instanceof Error ? cause.message : "Ошибка при создании платежа. Повторите попытку.")
        setLoading(false)
      }
    } catch {
      setServerError("Не удалось создать запись. Проверьте подключение к интернету и попробуйте снова.")
      setLoading(false)
    }
  }

  if (requestSent) {
    return (
      <section id="booking" className="scroll-mt-24 bg-porcelain px-6 py-20 sm:py-24">
        <div className="mx-auto max-w-lg text-center">
          <div className="mb-6 text-5xl">✅</div>
          <h2 className="font-serif text-3xl text-pine">Заявка отправлена</h2>
          <p className="mt-4 text-lg text-ink/65">В ближайшее время врач свяжется с вами для подтверждения записи.</p>
        </div>
      </section>
    )
  }

  return (
    <section id="booking" className="scroll-mt-24 bg-porcelain px-6 py-20 sm:py-24">
      <div className="mx-auto max-w-2xl">
        <div className="mb-10 text-center">
          <h2 className="font-serif text-4xl text-pine">Запись на консультацию</h2>
          <p className="mt-3 text-lg text-ink/65">Заполните форму, и мы свяжемся с вами для подтверждения.</p>
        </div>

        <div className="rounded-2xl bg-white p-6 shadow-sm sm:p-8">
          {/* Шаг 1: Выбор направления, даты, времени */}
          {step === 1 && (
            <div className="space-y-6">
              <div>
                <label htmlFor="direction" className="block text-sm font-medium text-ink mb-2">Направление</label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SERVICES.map((service) => (
                    <button
                      key={service.id}
                      type="button"
                      onClick={() => handleDirectionChange(service.id)}
                      className={`text-left px-4 py-3 rounded-xl border text-sm transition-all duration-200 ${
                        direction === service.id
                          ? "border-gold bg-gold/5 ring-2 ring-gold/20"
                          : "border-pine/10 hover:border-pine/30"
                      }`}
                    >
                      <div className="font-medium text-ink">{service.name}</div>
                      <div className="text-xs text-ink/50 mt-1">{service.price.toLocaleString("ru-RU")} ₽</div>
                    </button>
                  ))}
                </div>
                {errors.direction && <p className="text-red-500 text-xs mt-1">{errors.direction.message}</p>}
              </div>

              <div>
                <label htmlFor="date" className="block text-sm font-medium text-ink mb-2">Дата</label>
                <input
                  type="date"
                  id="date"
                  min={today}
                  {...register("date")}
                  className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm"
                />
                {errors.date && <p className="text-red-500 text-xs mt-1">{errors.date.message}</p>}
              </div>

              {date && (
                <div>
                  <label htmlFor="time" className="block text-sm font-medium text-ink mb-2">Время</label>
                  {slotsError ? (
                    <p className="text-amber-600 text-sm">Не удалось загрузить свободное время. Попробуйте другую дату.</p>
                  ) : availableSlots.length === 0 ? (
                    <p className="text-ink/50 text-sm">Загрузка доступного времени...</p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {availableSlots.map((slot) => (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setValue("time", slot)}
                          className={`px-3 py-2 rounded-xl border text-sm transition-all duration-200 ${
                            time === slot
                              ? "border-gold bg-gold/5 ring-2 ring-gold/20"
                              : "border-pine/10 hover:border-pine/30"
                          }`}
                        >
                          {slot}
                        </button>
                      ))}
                    </div>
                  )}
                  {errors.time && <p className="text-red-500 text-xs mt-1">{errors.time.message}</p>}
                </div>
              )}

              <div className="flex justify-end pt-4">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={!canProceed}
                  className={`px-8 py-3 rounded-xl font-semibold text-sm transition-all duration-300 ${
                    canProceed
                      ? "bg-pine text-cream hover:bg-pine/80 shadow-lg shadow-pine/10 active:scale-[0.98]"
                      : "bg-sage/50 text-ink/40 cursor-not-allowed"
                  }`}
                >
                  Продолжить
                </button>
              </div>
            </div>
          )}

          {/* Шаг 2: Анкета пациента */}
          {step === 2 && (
            <div className="space-y-6">
              <h3 className="font-serif text-xl text-pine">Информация о вашем здоровье</h3>
              <p className="text-sm text-ink/65">Пожалуйста, заполните анкету. Это поможет врачу подготовиться к консультации.</p>

              <div>
                <label htmlFor="reason" className="block text-sm font-medium text-ink mb-2">Причина обращения *</label>
                <textarea id="reason" {...register("reason")} rows={2} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="Например: беспокоят головные боли" />
                {errors.reason && <p className="text-red-500 text-xs mt-1">{errors.reason.message}</p>}
              </div>

              <div>
                <label htmlFor="complaints" className="block text-sm font-medium text-ink mb-2">Основные жалобы *</label>
                <textarea id="complaints" {...register("complaints")} rows={3} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="Опишите, что вас беспокоит" />
                {errors.complaints && <p className="text-red-500 text-xs mt-1">{errors.complaints.message}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="duration" className="block text-sm font-medium text-ink mb-2">Продолжительность симптомов</label>
                  <input type="text" id="duration" {...register("duration")} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="Например: 2 недели, 3 месяца" />
                </div>
                <div>
                  <label htmlFor="diagnoses" className="block text-sm font-medium text-ink mb-2">Имеющиеся диагнозы</label>
                  <input type="text" id="diagnoses" {...register("diagnoses")} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="Если знаете" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="medications" className="block text-sm font-medium text-ink mb-2">Принимаемые препараты</label>
                  <textarea id="medications" {...register("medications")} rows={2} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="Какие лекарства принимаете?" />
                </div>
                <div>
                  <label htmlFor="examinations" className="block text-sm font-medium text-ink mb-2">Проведённые обследования</label>
                  <textarea id="examinations" {...register("examinations")} rows={2} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="МРТ, КТ, анализы и т.д." />
                </div>
              </div>

              <div>
                <label htmlFor="additional" className="block text-sm font-medium text-ink mb-2">Дополнительные сведения</label>
                <textarea id="additional" {...register("additional")} rows={2} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="Всё, что считаете важным" />
              </div>

              <div className="flex justify-between pt-4">
                <button type="button" onClick={() => setStep(1)} className="text-ink/50 hover:text-pine font-medium text-sm transition-colors duration-300">← Назад</button>
                <button type="button" onClick={() => setStep(3)} className="bg-pine text-cream px-8 py-3 rounded-xl font-semibold text-sm hover:bg-pine/80 transition-all duration-300 shadow-lg shadow-pine/10 active:scale-[0.98]">Продолжить</button>
              </div>
            </div>
          )}

          {/* Шаг 3: Контактные данные и отправка */}
          {step === 3 && (
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
              <h3 className="font-serif text-xl text-pine">Контактные данные</h3>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="name" className="block text-sm font-medium text-ink mb-2">Имя *</label>
                  <input type="text" id="name" {...register("name")} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="Имя" />
                  {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name.message}</p>}
                </div>
                <div>
                  <label htmlFor="phone" className="block text-sm font-medium text-ink mb-2">Телефон *</label>
                  <input type="tel" id="phone" {...register("phone")} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="+7 (999) 000-00-00" />
                  {errors.phone && <p className="text-red-500 text-xs mt-1">{errors.phone.message}</p>}
                </div>
              </div>

              <div>
                <label htmlFor="email" className="block text-sm font-medium text-ink mb-2">Email для подтверждения *</label>
                <input type="email" required id="email" {...register("email")} className="w-full px-4 py-3 rounded-xl border border-pine/10 focus:border-gold focus:ring-2 focus:ring-gold/20 outline-none transition-all duration-200 text-sm" placeholder="email@example.com" />
                {errors.email && <p className="text-red-500 text-xs mt-1">{errors.email.message}</p>}
              </div>

              <div className="flex items-start gap-3">
                <input type="checkbox" id="consent" {...register("consent")} className="mt-1 w-4 h-4 rounded border-pine/20 text-gold focus:ring-teal-500" />
                <label htmlFor="consent" className="text-sm text-ink/60 leading-relaxed">
                  Я согласен на обработку персональных данных в соответствии с{" "}
                  <a href="/privacy/" className="text-spruce hover:underline" target="_blank">политикой конфиденциальности</a>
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
                <button type="button" onClick={() => setStep(2)} className="text-ink/50 hover:text-pine font-medium text-sm transition-colors duration-300">← Назад</button>
                <button type="submit" disabled={loading || !name || !phone}
                  className="bg-pine text-cream px-8 py-3 rounded-xl font-semibold text-sm hover:bg-pine/80 transition-all duration-300 shadow-lg shadow-pine/10 active:scale-[0.98] disabled:opacity-50"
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
