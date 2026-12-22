"use client"

import { useCallback, useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import type { IntegrationsData } from "@/lib/marketing/types"

type Provider = "yandex-metrika" | "yandex-direct" | "yandex-webmaster" | "google-search-console"
type Configured = Record<Provider, { configured: boolean }>
type ApiData = IntegrationsData & { configured: Configured }

const providers: Array<{ id: Provider; title: string; description: string }> = [
  { id: "yandex-metrika", title: "Яндекс.Метрика", description: "Статистика посещений, источников трафика, страниц и целей." },
  { id: "yandex-direct", title: "Яндекс.Директ", description: "Только отчёты по кампаниям: показы, клики и расходы. Управление рекламой отключено на уровне приложения." },
  { id: "yandex-webmaster", title: "Яндекс.Вебмастер", description: "Поисковые запросы, показы, клики и средняя позиция." },
  { id: "google-search-console", title: "Google Search Console", description: "Поисковые запросы, показы, клики, CTR и позиция. Запрашивается только read-only доступ." },
]

const inputClass = "w-full border border-sage bg-white px-3 py-2 text-sm text-ink placeholder:text-ink/35 focus:outline-none focus:ring-2 focus:ring-pine/30"
const buttonClass = "px-4 py-2 text-sm bg-pine text-white hover:bg-pine/90 disabled:opacity-50"

export default function IntegrationsPage() {
  const [data, setData] = useState<ApiData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [metrikaToken, setMetrikaToken] = useState("")
  const [counterId, setCounterId] = useState("")
  const [directToken, setDirectToken] = useState("")
  const [webmasterToken, setWebmasterToken] = useState("")
  const [googleClientId, setGoogleClientId] = useState("")
  const [googleClientSecret, setGoogleClientSecret] = useState("")
  const [googleSiteUrl, setGoogleSiteUrl] = useState("https://doctorguryanova.ru/")

  const refresh = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const response = await fetch("/api/marketing/integrations", { cache: "no-store" })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "Не удалось загрузить интеграции.")
      setData(payload)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get("google") === "connected") {
      setNotice("Google Search Console подключён. Доступ проверится при первом запросе данных.")
      void refresh()
    } else if (params.has("oauth_error")) {
      setError("Не удалось завершить подключение Google. Проверьте настройки OAuth и повторите попытку.")
    }
  }, [refresh])

  async function save(provider: Provider, credentials: Record<string, string>) {
    setBusy(provider)
    setError("")
    setNotice("")
    try {
      const response = await fetch("/api/marketing/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", provider, credentials }),
      })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "Не удалось сохранить настройки.")
      setNotice(payload.message || "Сохранено.")
      setMetrikaToken("")
      setCounterId("")
      setDirectToken("")
      setWebmasterToken("")
      setGoogleClientId("")
      setGoogleClientSecret("")
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка сохранения.")
    } finally {
      setBusy(null)
    }
  }

  async function disconnect(provider: Provider) {
    if (!window.confirm("Отключить интеграцию и удалить сохранённые учётные данные?")) return
    setBusy(provider)
    setError("")
    try {
      const response = await fetch("/api/marketing/integrations?provider=" + encodeURIComponent(provider), { method: "DELETE" })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "Не удалось отключить интеграцию.")
      setNotice("Интеграция отключена.")
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка отключения.")
    } finally {
      setBusy(null)
    }
  }

  async function startGoogleOAuth() {
    setBusy("google-oauth")
    setError("")
    try {
      const response = await fetch("/api/marketing/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start-google-oauth" }),
      })
      const payload = await response.json()
      if (!response.ok || !payload.authorizationUrl) throw new Error(payload.error || "Не удалось начать OAuth.")
      window.location.assign(payload.authorizationUrl)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка OAuth.")
      setBusy(null)
    }
  }

  if (loading && !data) return <div className="py-12 text-sm text-ink/50">Загружаем настройки интеграций…</div>

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Интеграции</h1>
        <button className="text-sm text-spruce underline" onClick={() => void refresh()} disabled={loading}>Обновить статусы</button>
      </div>
      <div className="border border-sage bg-white/70 p-4 text-sm text-ink/70 space-y-1">
        <p className="font-medium text-pine">Защита подключений</p>
        <p>Токены и OAuth-секреты сохраняются в Redis только в зашифрованном виде. Сами значения не возвращаются в интерфейс и не попадают в GitHub.</p>
        <p>Маркетинговый модуль использует подключённые сервисы только для чтения. Удаление подключения удаляет сохранённые учётные данные.</p>
      </div>
      {error && <div role="alert" className="border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="border border-sage bg-sage/40 p-3 text-sm text-pine">{notice}</div>}

      <div className="space-y-5">
        {providers.map((provider) => {
          const connected = data?.configured?.[provider.id]?.configured ?? false
          return (
            <section key={provider.id} className="border-t border-sage pt-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-medium text-ink">{provider.title}</h2>
                  <p className="mt-1 text-xs text-ink/55">{provider.description}</p>
                </div>
                <span className={cn("shrink-0 px-2 py-1 text-xs", connected ? "bg-sage text-pine" : "bg-porcelain text-ink/50")}>
                  {connected ? "Учётные данные сохранены" : "Не подключено"}
                </span>
              </div>

              {provider.id === "yandex-metrika" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-xs text-ink/60">OAuth-токен Яндекса
                    <input className={inputClass + " mt-1"} type="password" autoComplete="new-password" value={metrikaToken} onChange={e => setMetrikaToken(e.target.value)} placeholder="Вставьте токен здесь" />
                  </label>
                  <label className="text-xs text-ink/60">ID счётчика
                    <input className={inputClass + " mt-1"} inputMode="numeric" value={counterId} onChange={e => setCounterId(e.target.value)} placeholder="Например, 12345678" />
                  </label>
                  <div className="md:col-span-2 text-xs text-ink/50">Токен можно получить в приложении Яндекс OAuth с правом чтения статистики Метрики. Не отправляйте его в чат.</div>
                  <div className="md:col-span-2 flex flex-wrap gap-2">
                    <button className={buttonClass} disabled={busy !== null || !metrikaToken.trim() || !counterId.trim()} onClick={() => void save(provider.id, { token: metrikaToken, counterId })}>Сохранить подключение</button>
                    {connected && <button className="px-4 py-2 text-sm border border-sage text-ink/70" disabled={busy !== null} onClick={() => void disconnect(provider.id)}>Отключить</button>}
                  </div>
                </div>
              )}

              {provider.id === "yandex-direct" && (
                <div className="space-y-3">
                  <label className="block text-xs text-ink/60">OAuth-токен Яндекс.Директа
                    <input className={inputClass + " mt-1"} type="password" autoComplete="new-password" value={directToken} onChange={e => setDirectToken(e.target.value)} placeholder="Вставьте токен здесь" />
                  </label>
                  <p className="text-xs text-amber-800 bg-amber-50 p-3">Важно: OAuth-токен Директа сам по себе может давать широкие права. Приложение будет выполнять только запросы отчётов (чтение), но права токена определяются Яндексом. Для API также может потребоваться одобрение доступа приложения.</p>
                  <div className="flex flex-wrap gap-2">
                    <a className="text-xs text-spruce underline self-center" href="https://yandex.ru/dev/direct/doc/ru/concepts/auth-token" target="_blank" rel="noreferrer">Как получить токен</a>
                    <button className={buttonClass} disabled={busy !== null || !directToken.trim()} onClick={() => void save(provider.id, { token: directToken })}>Сохранить подключение</button>
                    {connected && <button className="px-4 py-2 text-sm border border-sage text-ink/70" disabled={busy !== null} onClick={() => void disconnect(provider.id)}>Отключить</button>}
                  </div>
                </div>
              )}

              {provider.id === "yandex-webmaster" && (
                <div className="space-y-3">
                  <label className="block text-xs text-ink/60">OAuth-токен Яндекс.Вебмастера
                    <input className={inputClass + " mt-1"} type="password" autoComplete="new-password" value={webmasterToken} onChange={e => setWebmasterToken(e.target.value)} placeholder="Вставьте токен здесь" />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <a className="text-xs text-spruce underline self-center" href="https://yandex.ru/dev/webmaster/doc/ru/tasks/how-to-get-oauth" target="_blank" rel="noreferrer">Как получить токен</a>
                    <button className={buttonClass} disabled={busy !== null || !webmasterToken.trim()} onClick={() => void save(provider.id, { token: webmasterToken })}>Сохранить подключение</button>
                    {connected && <button className="px-4 py-2 text-sm border border-sage text-ink/70" disabled={busy !== null} onClick={() => void disconnect(provider.id)}>Отключить</button>}
                  </div>
                </div>
              )}

              {provider.id === "google-search-console" && (
                <div className="space-y-3">
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="text-xs text-ink/60">OAuth Client ID
                      <input className={inputClass + " mt-1"} value={googleClientId} onChange={e => setGoogleClientId(e.target.value)} placeholder="...apps.googleusercontent.com" />
                    </label>
                    <label className="text-xs text-ink/60">OAuth Client Secret
                      <input className={inputClass + " mt-1"} type="password" autoComplete="new-password" value={googleClientSecret} onChange={e => setGoogleClientSecret(e.target.value)} placeholder="Секрет приложения Google" />
                    </label>
                    <label className="text-xs text-ink/60 md:col-span-2">Адрес свойства Search Console
                      <input className={inputClass + " mt-1"} value={googleSiteUrl} onChange={e => setGoogleSiteUrl(e.target.value)} placeholder="https://doctorguryanova.ru/" />
                    </label>
                  </div>
                  <div className="bg-porcelain p-3 text-xs text-ink/65 space-y-1">
                    <p className="font-medium text-ink">Перед подключением</p>
                    <p>В Google Cloud создайте OAuth Client ID типа «Web application» и добавьте этот точный Redirect URI:</p>
                    <code className="block break-all select-all">https://doctorguryanova.ru/api/integrations/google/callback</code>
                    <p>Включите Search Console API. Запрашивается только <code>webmasters.readonly</code>.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button className={buttonClass} disabled={busy !== null || !googleClientId.trim() || !googleClientSecret.trim() || !googleSiteUrl.trim()} onClick={() => void save(provider.id, { clientId: googleClientId, clientSecret: googleClientSecret, siteUrl: googleSiteUrl })}>Сохранить настройки Google</button>
                    {connected && <button className="px-4 py-2 text-sm border border-sage text-ink/70" disabled={busy !== null} onClick={() => void disconnect(provider.id)}>Отключить</button>}
                    <button className="px-4 py-2 text-sm border border-pine text-pine disabled:opacity-50" disabled={busy !== null || !connected} onClick={() => void startGoogleOAuth()}>{busy === "google-oauth" ? "Переходим…" : "Подключить Google аккаунт"}</button>
                  </div>
                </div>
              )}
            </section>
          )
        })}
      </div>

      <section className="border-t border-sage pt-4 space-y-2">
        <h2 className="text-base font-medium text-ink">Служебные подключения</h2>
        {(data?.integrations || []).filter(item => item.id === "redis" || item.id === "email").map(item => (
          <div key={item.id} className="flex items-center justify-between gap-3 text-sm">
            <span>{item.label}</span><span className="text-xs text-ink/50">{item.status === "not-configured" ? "Не настроено" : item.status === "partial" ? "Требует проверки" : item.status}</span>
          </div>
        ))}
      </section>
    </div>
  )
}
