"use client"

import { useState, useEffect, useCallback } from "react"

const AVAILABLE_PROVIDERS = [
  {
    id: "gigachat",
    label: "GigaChat (Сбер)",
    requiresClientId: true,
    requiresApiKey: true,
    requiresBaseUrl: false,
    defaultModel: "GigaChat:latest",
    models: ["GigaChat:latest", "GigaChat-Pro:latest", "GigaChat-Plus:latest"],
  },
  {
    id: "openai-compatible",
    label: "OpenAI-совместимый",
    requiresClientId: false,
    requiresApiKey: true,
    requiresBaseUrl: true,
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4-turbo", "deepseek-chat", "qwen-turbo"],
  },
]

interface AIConfig {
  configured: boolean
  vercelGigachat?: boolean
  providerId: string | null
  model: string | null
  baseUrl: string
  clientId: string
  apiKeyPreview: string
  enabled: boolean
  configuredAt: string | null
}

export default function AISettingsPage() {
  const [config, setConfig] = useState<AIConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [providerId, setProviderId] = useState("gigachat")
  const [model, setModel] = useState("GigaChat:latest")
  const [baseUrl, setBaseUrl] = useState("")
  const [clientId, setClientId] = useState("")
  const [apiKey, setApiKey] = useState("")
  const [testResult, setTestResult] = useState<{ ok: boolean; error?: string } | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState("")
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ai?mode=full")
      if (res.ok) {
        const data = await res.json()
        setConfig(data)
        if (data.configured) {
          setProviderId(data.providerId)
          setModel(data.model || "")
          setBaseUrl(data.baseUrl || "")
          setClientId(data.clientId || "")
        }
      }
    } catch { /* ignore */ }
    setLoading(false)
  }, [])

  useEffect(() => { loadConfig() }, [loadConfig])

  const provider = AVAILABLE_PROVIDERS.find(p => p.id === providerId)
  const models = provider?.models || []

  const handleProviderChange = (id: string) => {
    setProviderId(id)
    const p = AVAILABLE_PROVIDERS.find(pr => pr.id === id)
    if (p) {
      setModel(p.defaultModel)
      if (!p.requiresBaseUrl) setBaseUrl("")
      if (!p.requiresClientId) setClientId("")
    }
    setTestResult(null)
  }

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await fetch("/api/admin/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test",
          providerId,
          clientId,
          apiKey,
          baseUrl,
          model,
        }),
      })
      const data = await res.json()
      setTestResult(data)
    } catch {
      setTestResult({ ok: false, error: "Ошибка сети" })
    }
    setTesting(false)
  }

  const handleSave = async () => {
    setSaving(true)
    setSaveMessage("")
    try {
      const res = await fetch("/api/admin/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          providerId,
          model,
          baseUrl,
          clientId,
          apiKey,
        }),
      })
      if (res.ok) {
        setSaveMessage("✅ Настройки сохранены")
        await loadConfig()
      } else {
        const data = await res.json()
        setSaveMessage(`❌ ${data.error || "Ошибка сохранения"}`)
      }
    } catch {
      setSaveMessage("❌ Ошибка сети")
    }
    setSaving(false)
  }

  const handleDelete = async () => {
    try {
      await fetch("/api/admin/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete" }),
      })
      setConfig(null)
      setApiKey("")
      setClientId("")
      setShowDeleteConfirm(false)
      setSaveMessage("✅ Подключение удалено")
    } catch {
      setSaveMessage("❌ Ошибка удаления")
    }
  }

  const handleToggle = async (enabled: boolean) => {
    try {
      await fetch("/api/admin/ai", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle", enabled }),
      })
      await loadConfig()
    } catch { /* ignore */ }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="text-ink/50">Загрузка...</div>
      </div>
    )
  }

  const isConfigured = config?.configured

  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="font-serif text-3xl text-pine">Настройки ИИ-маркетолога</h1>
      <p className="mt-2 text-ink/65">Подключите AI-провайдера для маркетингового анализа и рекомендаций.</p>

      {/* Current status */}
      {isConfigured && (
        <div className="mt-6 rounded-sm border border-sage bg-sage/20 p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-pine">
                Статус: {config?.enabled ? "🟢 Активен" : "🔴 Отключён"}
              </p>
              <p className="mt-1 text-sm text-ink/65">
                Провайдер: {config?.providerId === "gigachat" ? "GigaChat" : config?.providerId === "openai-compatible" ? "OpenAI-совместимый" : config?.providerId}
                {config?.model ? ` · Модель: ${config.model}` : ""}
              </p>
              <p className="text-xs text-ink/50 mt-1">
                API-ключ: {config?.apiKeyPreview || "..."}
                {config?.configuredAt ? ` · Настроено: ${new Date(config.configuredAt).toLocaleDateString("ru-RU")}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => handleToggle(!config?.enabled)}
                className={`px-4 py-2 text-sm font-medium transition-colors ${
                  config?.enabled
                    ? "bg-amber-100 text-amber-800 hover:bg-amber-200"
                    : "bg-sage text-pine hover:bg-sage/80"
                }`}
              >
                {config?.enabled ? "Отключить" : "Включить"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Provider selection */}
      <div className="mt-8 space-y-6">
        <div>
          <label className="block text-sm font-medium text-ink mb-2">Провайдер</label>
          <select
            value={providerId}
            onChange={(e) => handleProviderChange(e.target.value)}
            className="w-full border border-pine/10 px-4 py-3 text-sm outline-none transition-colors focus:border-gold"
          >
            {AVAILABLE_PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </div>

        {/* Model selection */}
        <div>
          <label className="block text-sm font-medium text-ink mb-2">Модель</label>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-full border border-pine/10 px-4 py-3 text-sm outline-none transition-colors focus:border-gold"
          >
            {models.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>

        {/* API Base URL (for OpenAI-compatible) */}
        {provider?.requiresBaseUrl && (
          <div>
            <label className="block text-sm font-medium text-ink mb-2">API Base URL</label>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
              className="w-full border border-pine/10 px-4 py-3 text-sm outline-none transition-colors focus:border-gold"
            />
          </div>
        )}

        {/* Client ID (for GigaChat) */}
        {provider?.requiresClientId && (
          <div>
            <label className="block text-sm font-medium text-ink mb-2">Client ID</label>
            <input
              type="text"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder=""
              className="w-full border border-pine/10 px-4 py-3 text-sm outline-none transition-colors focus:border-gold"
            />
          </div>
        )}

        {/* API Key / Secret */}
        <div>
          <label className="block text-sm font-medium text-ink mb-2">
            {provider?.id === "gigachat" ? "Client Secret" : "API Key"}
          </label>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={isConfigured ? "Оставьте пустым, чтобы сохранить текущий ключ" : "Введите ключ API"}
            className="w-full border border-pine/10 px-4 py-3 text-sm outline-none transition-colors focus:border-gold"
          />
          <p className="mt-1 text-xs text-ink/50">Ключ хранится в зашифрованном виде и никогда не передаётся в браузер</p>
        </div>

        {/* Test connection */}
        <div className="flex items-center gap-4">
          <button
            onClick={handleTest}
            disabled={testing || (!apiKey && !config?.configured)}
            className="border border-pine/20 px-5 py-2.5 text-sm font-medium text-ink/75 transition-colors hover:border-pine hover:text-pine disabled:opacity-40"
          >
            {testing ? "Проверка..." : "Проверить подключение"}
          </button>
          {testResult && (
            <span className={`text-sm ${testResult.ok ? "text-spruce" : "text-red-600"}`}>
              {testResult.ok ? "✅ Подключение работает" : `❌ ${testResult.error}`}
            </span>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-4 pt-4 border-t border-pine/10">
          <button
            onClick={handleSave}
            disabled={saving || (!apiKey && !config?.configured)}
            className="bg-pine px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-spruce disabled:opacity-40"
          >
            {saving ? "Сохранение..." : "Сохранить настройки"}
          </button>

          {isConfigured && (
            <button
              onClick={() => setShowDeleteConfirm(true)}
              className="px-5 py-3 text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
            >
              Удалить подключение
            </button>
          )}

          {saveMessage && (
            <span className="text-sm text-ink/65">{saveMessage}</span>
          )}
        </div>

        {/* Delete confirmation */}
        {showDeleteConfirm && (
          <div className="rounded-sm border border-red-200 bg-red-50 p-5">
            <p className="text-sm font-medium text-red-800">Удалить подключение ИИ?</p>
            <p className="mt-1 text-sm text-red-600">Все настройки провайдера будут удалены. История диалогов сохранится.</p>
            <div className="mt-3 flex gap-3">
              <button onClick={handleDelete} className="bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700">
                Удалить
              </button>
              <button onClick={() => setShowDeleteConfirm(false)} className="border border-pine/20 px-4 py-2 text-sm text-ink/75 hover:bg-pine/5">
                Отмена
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Vercel GigaChat info */}
      {config?.vercelGigachat && (
        <div className="rounded-sm border border-sage bg-sage/10 p-5 mb-6">
          <h3 className="font-medium text-spruce">✅ GigaChat подключён через Vercel</h3>
          <p className="mt-1 text-sm text-ink/65">
            Переменные окружения GIGACHAT_CLIENT_ID и GIGACHAT_CLIENT_SECRET заданы в Vercel.
            Провайдер работает автоматически. Вы можете сохранить настройки в Redis, чтобы переопределить конфигурацию.
          </p>
        </div>
      )}

      {/* Info box */}
      <div className="mt-10 rounded-sm border border-pine/10 bg-porcelain p-5">
        <h3 className="font-medium text-pine">О безопасности</h3>
        <ul className="mt-2 space-y-1 text-sm text-ink/65">
          <li>🔐 API-ключи шифруются AES-256-GCM перед сохранением</li>
          <li>🛡️ Ключ шифрования — ADMIN_API_SECRET из переменных окружения</li>
          <li>👁️ Ключ никогда не показывается полностью в интерфейсе</li>
          <li>📋 История диалогов хранится в Redis с TTL 90 дней</li>
          <li>🚫 Медицинские данные не передаются ИИ</li>
        </ul>
      </div>
    </div>
  )
}
