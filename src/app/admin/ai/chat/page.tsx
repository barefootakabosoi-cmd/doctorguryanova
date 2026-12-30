"use client"

import { useState, useEffect, useRef, useCallback } from "react"

interface ChatMessage {
  role: "user" | "assistant" | "system"
  content: string
  timestamp: string
}

interface ChatSession {
  id: string
  title: string
  messages: ChatMessage[]
  createdAt: string
  updatedAt: string
}

interface SourceHealth {
  id: string
  configured: boolean | null
  requestSucceeded: boolean | null
  dataReceived: boolean | null
  fresh: boolean | null
  complete: boolean | null
  status: string
  details: string[]
}

interface Recommendation {
  id: string
  title: string
  description: string
  basis: string
  priority: "critical" | "high" | "medium" | "low"
  expectedEffect: string
  effort: "minimal" | "small" | "medium" | "significant"
  actions: string[]
  verificationMethod: string
  status: "new" | "accepted" | "in-progress" | "done" | "dismissed"
  createdAt: string
}

const STATUS_LABELS: Record<string, string> = {
  new: "Новая", accepted: "Принята", "in-progress": "В работе",
  done: "Выполнена", dismissed: "Отклонена",
}

const PRIORITY_LABELS: Record<string, string> = {
  critical: "Критичный", high: "Высокий", medium: "Средний", low: "Низкий",
}

const EFFORT_LABELS: Record<string, string> = {
  minimal: "Минимальная", small: "Небольшая", medium: "Средняя", significant: "Значительная",
}

export default function AIChatPage() {
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [currentSession, setCurrentSession] = useState<ChatSession | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [aiConfigured, setAiConfigured] = useState(false)
  const [recommendations, setRecommendations] = useState<Recommendation[]>([])
  const [showRecs, setShowRecs] = useState(false)
  const [sourceHealth, setSourceHealth] = useState<SourceHealth[]>([])
  const [sourceHealthAt, setSourceHealthAt] = useState<string | null>(null)
  const [sourceHealthError, setSourceHealthError] = useState("")
  const [sourceHealthLoading, setSourceHealthLoading] = useState(true)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const loadSessions = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ai/chat")
      if (res.ok) {
        const data = await res.json()
        setSessions(data.sessions || [])
      }
    } catch { /* ignore */ }
  }, [])

  const loadSourceHealth = useCallback(async () => {
    setSourceHealthError("")
    try {
      const res = await fetch("/api/admin/ai/source-health", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Не удалось загрузить состояние источников")
      setSourceHealth(Array.isArray(data.sources) ? data.sources : [])
      setSourceHealthAt(typeof data.generatedAt === "string" ? data.generatedAt : null)
    } catch (e) {
      setSourceHealthError(e instanceof Error ? e.message : "Состояние источников недоступно")
    } finally {
      setSourceHealthLoading(false)
    }
  }, [])

  const checkConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ai")
      if (res.ok) {
        const data = await res.json()
        setAiConfigured(data.configured && data.enabled)
      }
    } catch { /* ignore */ }
  }, [])

  useEffect(() => { checkConfig(); loadSessions(); loadRecommendations(); loadSourceHealth() }, [checkConfig, loadSessions, loadSourceHealth])

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }) }, [messages])

  const loadRecommendations = async () => {
    try {
      const res = await fetch("/api/admin/ai/recommendations")
      if (res.ok) { const d = await res.json(); setRecommendations(d.recommendations || []) }
    } catch { /* ignore */ }
  }

  const selectSession = async (sessionId: string) => {
    try {
      const res = await fetch(`/api/admin/ai/chat?sessionId=${sessionId}`)
      if (res.ok) { const d = await res.json(); setCurrentSession(d); setMessages(d.messages || []) }
    } catch { /* ignore */ }
  }

  const newSession = () => { setCurrentSession(null); setMessages([]); setInput(""); setError("") }

  const sendMessage = async () => {
    if (!input.trim() || loading) return
    const msg = input.trim(); setInput(""); setLoading(true); setError("")
    setMessages(prev => [...prev, { role: "user", content: msg, timestamp: new Date().toISOString() }])

    try {
      const res = await fetch("/api/admin/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: currentSession?.id, message: msg }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || "Ошибка"); return }

      const sr = await fetch(`/api/admin/ai/chat?sessionId=${data.sessionId}`)
      if (sr.ok) { const sd = await sr.json(); setCurrentSession(sd); setMessages(sd.messages || []) }
      await loadSessions(); await loadRecommendations()
    } catch { setError("Ошибка сети") }
    setLoading(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage() }
  }

  const generateRecs = async () => {
    try {
      const res = await fetch("/api/admin/ai/recommendations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate" }),
      })
      if (res.ok) await loadRecommendations()
    } catch { /* ignore */ }
  }

  const updateRecStatus = async (id: string, status: string, reason?: string) => {
    try {
      await fetch("/api/admin/ai/recommendations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update-status", id, status, reason }),
      })
      await loadRecommendations()
    } catch { /* ignore */ }
  }

  const qualityLabel = (value: boolean | null) => value === true ? "Да" : value === false ? "Нет" : "Не подтверждено"

  const sourceStatusLabel = (value: string) => ({
    ok: "Запрос успешен", empty: "Пустой ответ", partial: "Частичные данные",
    error: "Ошибка", "not-configured": "Не настроено", unknown: "Неизвестно",
  }[value] || value)

  const priorityClass = (p: string) => {
    switch (p) {
      case "critical": return "text-red-600 bg-red-50 border-red-200"
      case "high": return "text-amber-700 bg-amber-50 border-amber-200"
      case "medium": return "text-blue-700 bg-blue-50 border-blue-200"
      case "low": return "text-ink/60 bg-porcelain border-pine/10"
      default: return "text-ink/60 bg-porcelain border-pine/10"
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="font-serif text-3xl text-pine">ИИ-маркетолог</h1>
          <p className="mt-1 text-sm text-ink/65">
            {aiConfigured
              ? "🟢 ИИ подключён — задавайте вопросы о маркетинге сайта"
              : "🔴 ИИ не настроен — перейдите в Настройки ИИ для подключения"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <a href="/admin/business-director/integrations" className="border border-pine/20 px-4 py-2 text-sm text-ink/75 transition-colors hover:border-pine hover:text-pine">
            Подключения API
          </a>
          <a href="/admin/ai/tasks" className="border border-pine/20 px-4 py-2 text-sm text-ink/75 transition-colors hover:border-pine hover:text-pine">
            Задачи и согласования
          </a>
          <button onClick={() => setShowRecs(!showRecs)}
            className={`px-4 py-2 text-sm font-medium transition-colors ${
              showRecs ? "bg-sage text-pine" : "border border-pine/20 text-ink/75 hover:border-pine"
            }`}>
            Рекомендации ({recommendations.filter(r => r.status === "new").length})
          </button>
          <button onClick={newSession}
            className="border border-pine/20 px-4 py-2 text-sm font-medium text-ink/75 transition-colors hover:border-pine hover:text-pine">
            + Новый диалог
          </button>
        </div>
      </div>

      <section className="mb-6 rounded-sm border border-pine/10 bg-white p-4" aria-label="Состояние источников данных">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl text-pine">Состояние данных и интеграций</h2>
            <p className="mt-1 text-xs text-ink/50">
              {sourceHealthAt ? `Проверено: ${new Date(sourceHealthAt).toLocaleString("ru-RU")}` : "Проверка источников"}
            </p>
          </div>
          <button onClick={() => void loadSourceHealth()} disabled={sourceHealthLoading}
            className="border border-pine/20 px-3 py-2 text-xs text-pine hover:bg-sage/30 disabled:opacity-50">
            {sourceHealthLoading ? "Проверяем…" : "Обновить состояние"}
          </button>
        </div>
        {sourceHealthError && <p role="alert" className="mt-3 text-sm text-red-700">{sourceHealthError}</p>}
        {!sourceHealthError && sourceHealth.length === 0 && sourceHealthLoading
          ? <p className="mt-3 text-sm text-ink/50">Загружаем состояние источников…</p>
          : <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {sourceHealth.map(source => (
                <article key={source.id} className="rounded-sm border border-pine/10 bg-porcelain/50 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="break-all text-sm font-medium text-pine">{source.id}</h3>
                    <span className="shrink-0 text-[11px] text-ink/55">{sourceStatusLabel(source.status)}</span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-ink/50">Настроен</dt><dd>{qualityLabel(source.configured)}</dd>
                    <dt className="text-ink/50">Запрос успешен</dt><dd>{qualityLabel(source.requestSucceeded)}</dd>
                    <dt className="text-ink/50">Данные получены</dt><dd>{qualityLabel(source.dataReceived)}</dd>
                    <dt className="text-ink/50">Свежесть</dt><dd>{qualityLabel(source.fresh)}</dd>
                    <dt className="text-ink/50">Полнота</dt><dd>{qualityLabel(source.complete)}</dd>
                  </dl>
                  {source.details?.length > 0 && <p className="mt-2 text-xs leading-5 text-ink/55">{source.details.join(" ")}</p>}
                </article>
              ))}
            </div>}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[280px_1fr]">
        <div className="rounded-sm border border-pine/10 bg-white">
          <div className="border-b border-pine/10 px-4 py-3">
            <h2 className="text-sm font-semibold text-pine">История диалогов</h2>
          </div>
          <div className="max-h-[600px] overflow-y-auto">
            {sessions.length === 0
              ? <p className="px-4 py-6 text-sm text-ink/40">Нет диалогов</p>
              : sessions.map(s => (
                  <button key={s.id} onClick={() => selectSession(s.id)}
                    className={`w-full border-b border-pine/5 px-4 py-3 text-left text-sm transition-colors hover:bg-sage/30 ${
                      currentSession?.id === s.id ? "bg-sage/30" : ""
                    }`}>
                    <p className="truncate font-medium text-ink/80">{s.title}</p>
                    <p className="mt-0.5 text-xs text-ink/40">{new Date(s.updatedAt).toLocaleDateString("ru-RU")}</p>
                  </button>
                ))
            }
          </div>
        </div>

        <div className="flex flex-col rounded-sm border border-pine/10 bg-white">
          <div className="flex-1 space-y-4 overflow-y-auto p-6 min-h-[400px] max-h-[500px]">
            {messages.length === 0 && !error && (
              <div className="flex h-full items-center justify-center">
                <div className="max-w-md text-center">
                  <p className="font-serif text-xl text-pine">Чем могу помочь?</p>
                  <p className="mt-2 text-sm text-ink/65">
                    Спросите о маркетинге сайта, продвижении, SEO, аналитике или планировании.
                  </p>
                  <div className="mt-6 flex flex-wrap justify-center gap-2">
                    {["Как улучшить видимость сайта?", "Какие страницы требуют внимания?",
                      "Что делать для привлечения пациентов?", "Оцени результаты за месяц",
                    ].map(q => (
                      <button key={q} onClick={() => { setInput(q); setError("") }}
                        className="rounded-sm border border-pine/15 px-3 py-1.5 text-xs text-ink/65 transition-colors hover:border-pine hover:text-pine">
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {messages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[80%] rounded-sm px-4 py-3 text-sm leading-7 ${
                  msg.role === "user" ? "bg-pine text-white" : "bg-porcelain text-ink/80"
                }`}>
                  <div className="whitespace-pre-wrap">{msg.content}</div>
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="max-w-[80%] rounded-sm bg-porcelain px-4 py-3 text-sm text-ink/50">
                  <span className="animate-pulse">Думаю...</span>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-sm border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {error}
                {error.includes("не настроен") && (
                  <a href="/admin/ai" className="ml-2 font-medium underline">Настроить ИИ</a>
                )}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          <div className="border-t border-pine/10 p-4">
            <div className="flex gap-3">
              <textarea value={input} onChange={e => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={aiConfigured ? "Задайте вопрос о маркетинге..." : "ИИ не настроен"}
                disabled={!aiConfigured} rows={2}
                className="flex-1 resize-none border border-pine/10 px-4 py-3 text-sm outline-none transition-colors focus:border-gold disabled:opacity-40" />
              <button onClick={sendMessage}
                disabled={!input.trim() || loading || !aiConfigured}
                className="bg-pine px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-spruce disabled:opacity-40">
                {loading ? "..." : "→"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {showRecs && (
        <div className="mt-6 rounded-sm border border-pine/10 bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-serif text-xl text-pine">Рекомендации ИИ</h2>
            <button onClick={generateRecs}
              className="border border-pine/20 px-4 py-2 text-sm font-medium text-ink/75 transition-colors hover:border-pine hover:text-pine">
              Сгенерировать рекомендации
            </button>
          </div>

          {recommendations.length === 0
            ? <p className="text-sm text-ink/40">Пока нет рекомендаций.</p>
            : <div className="space-y-4">
                {recommendations.map(rec => (
                  <div key={rec.id} className={`rounded-sm border p-4 ${priorityClass(rec.priority)}`}>
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-3 flex-wrap">
                          <h3 className="font-semibold">{rec.title}</h3>
                          <span className="rounded-sm bg-white/50 px-2 py-0.5 text-xs font-medium">{PRIORITY_LABELS[rec.priority] || rec.priority}</span>
                          <span className="rounded-sm bg-white/50 px-2 py-0.5 text-xs">{EFFORT_LABELS[rec.effort] || rec.effort}</span>
                          <span className="rounded-sm bg-white/50 px-2 py-0.5 text-xs">{STATUS_LABELS[rec.status] || rec.status}</span>
                        </div>
                        <p className="mt-2 text-sm leading-6 opacity-80">{rec.description}</p>
                        {rec.basis && <p className="mt-1 text-xs opacity-60">Основание: {rec.basis}</p>}
                        {rec.actions.length > 0 && (
                          <div className="mt-2">
                            <p className="text-xs font-medium opacity-60">Действия:</p>
                            <ul className="mt-1 list-inside list-disc text-xs opacity-60">
                              {rec.actions.map((a, i) => <li key={i}>{a}</li>)}
                            </ul>
                          </div>
                        )}
                        {rec.expectedEffect && <p className="mt-1 text-xs opacity-60">Ожидаемый эффект: {rec.expectedEffect}</p>}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {rec.status === "new" && (
                          <>
                            <button onClick={() => updateRecStatus(rec.id, "accepted")} className="rounded-sm bg-pine px-3 py-1.5 text-xs font-medium text-white hover:bg-spruce">Принять</button>
                            <button onClick={() => updateRecStatus(rec.id, "dismissed")} className="rounded-sm border border-pine/20 px-3 py-1.5 text-xs text-ink/60 hover:border-red-300 hover:text-red-600">Отклонить</button>
                          </>
                        )}
                        {rec.status === "accepted" && (
                          <button onClick={() => updateRecStatus(rec.id, "in-progress")} className="rounded-sm bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-200">В работу</button>
                        )}
                        {rec.status === "in-progress" && (
                          <button onClick={() => updateRecStatus(rec.id, "done")} className="rounded-sm bg-sage px-3 py-1.5 text-xs font-medium text-pine hover:bg-sage/80">Выполнено</button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
          }
        </div>
      )}
    </div>
  )
}
