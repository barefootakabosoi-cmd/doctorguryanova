"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"

type TaskStatus = "proposed" | "awaiting_approval" | "approved" | "running" | "completed" | "failed" | "cancelled"
type TaskRisk = "read_only" | "internal" | "external" | "financial" | "medical_content"

interface AgentTask {
  id: string
  title: string
  description: string
  rationale: string
  risk: TaskRisk
  status: TaskStatus
  createdAt: string
  updatedAt: string
  createdBy: "ai" | "admin" | "system"
  attempts?: number
  verificationSourceId?: string
  approval?: { requestedAt: string; approvedAt?: string; approvedBy?: string; note?: string }
  resultSummary?: string
  errorCode?: string
  tool?: { name: string; input: { period: "7d" | "30d" | "90d" } }
  proposal?: {
    category: "technical_seo" | "performance" | "accessibility" | "analytics"
    targetPath: string
    changeSummary: string
    expectedImpact: string
    evidence: string[]
  }
}
interface AuditEntry {
  id: string
  event: string
  actor: string
  timestamp: string
  summary: string
}
interface SourceHealth {
  id: string
  label: string
  configured: boolean | null
  requestSucceeded: boolean | null
  dataReceived: boolean | null
  fresh: boolean | null
  complete: boolean | null
  status: string
  details: string[]
}
interface TechnicalPRChecks {
  state: "pending" | "success" | "failure" | "no_checks"
  total: number
  completed: number
  pending: number
  failed: number
  checks: Array<{ name: string; status: string; conclusion: string | null; url: string | null }>
}
interface MonitoringRun {
  id: string
  date: string
  finishedAt: string
  trigger: "manual" | "cron"
  status: "completed" | "attention_required"
  checks: Array<{ tool: string; status: "completed" | "failed" }>
  alertsCreated: number
  seoIssueTasksCreated?: number
  seoIssueTaskCreationFailed?: boolean
  verifiedSourceCount: number
  unresolvedSourceTaskCount: number
  executionScope: "read_only"
}

const STATUS: Record<TaskStatus, string> = {
  proposed: "Предложена",
  awaiting_approval: "Ожидает согласования",
  approved: "Согласована — не запущена",
  running: "Выполняется",
  completed: "Завершена",
  failed: "Ошибка",
  cancelled: "Отменена",
}
const RISK: Record<TaskRisk, string> = {
  read_only: "Только чтение",
  internal: "Внутренняя",
  external: "Внешнее действие",
  financial: "Финансовое действие",
  medical_content: "Медицинский контент запрещён",
}
const EVENT: Record<string, string> = {
  created: "Создана",
  approval_requested: "Запрошено согласование",
  approved: "Согласована",
  started: "Запущена",
  completed: "Завершена",
  failed: "Ошибка",
  cancelled: "Отменена",
}
const date = (value: string) => new Date(value).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })

export default function AITasksPage() {
  const [tasks, setTasks] = useState<AgentTask[]>([])
  const [githubConfigured, setGithubConfigured] = useState(false)
  const [ciCheck, setCiCheck] = useState<{ taskId: string; checks: TechnicalPRChecks; checkedAt: string } | null>(null)
  const [ciBusy, setCiBusy] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [runs, setRuns] = useState<MonitoringRun[]>([])
  const [runsLoading, setRunsLoading] = useState(true)
  const [sourceHealth, setSourceHealth] = useState<SourceHealth[]>([])
  const [sourceHealthAt, setSourceHealthAt] = useState<string | null>(null)
  const [sourceHealthLoading, setSourceHealthLoading] = useState(true)
  const [filter, setFilter] = useState<"all" | TaskStatus>("all")
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [monitorBusy, setMonitorBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const loadTasks = useCallback(async () => {
    setError("")
    try {
      const res = await fetch("/api/admin/ai/tasks", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Ошибка загрузки: ${res.status}`)
      setTasks(Array.isArray(data.tasks) ? data.tasks : [])
      setGithubConfigured(data.technicalPrConfigured === true)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить задачи")
    } finally {
      setLoading(false)
    }
  }, [])

  const loadRuns = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ai/tasks?runs=1", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Не удалось загрузить историю мониторинга")
      setRuns(Array.isArray(data.runs) ? data.runs : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить историю мониторинга")
    } finally {
      setRunsLoading(false)
    }
  }, [])

  const loadSourceHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ai/source-health", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Не удалось загрузить качество источников")
      setSourceHealth(Array.isArray(data.sources) ? data.sources : [])
      setSourceHealthAt(typeof data.generatedAt === "string" ? data.generatedAt : null)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить качество источников")
    } finally {
      setSourceHealthLoading(false)
    }
  }, [])

  const loadAudit = useCallback(async (taskId: string) => {
    try {
      const res = await fetch(`/api/admin/ai/tasks?taskId=${encodeURIComponent(taskId)}`, { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Не удалось загрузить историю")
      setAudit(Array.isArray(data.audit) ? data.audit : [])
    } catch (e) {
      setAudit([])
      setError(e instanceof Error ? e.message : "Не удалось загрузить историю")
    }
  }, [])

  useEffect(() => { void loadTasks(); void loadRuns(); void loadSourceHealth() }, [loadTasks, loadRuns, loadSourceHealth])
  useEffect(() => { if (selected) void loadAudit(selected); else setAudit([]) }, [selected, loadAudit])

  const filtered = useMemo(() => filter === "all" ? tasks : tasks.filter(task => task.status === filter), [tasks, filter])
  const active = tasks.find(task => task.id === selected) || null
  const pendingCount = tasks.filter(task => task.status === "awaiting_approval").length

  async function runMonitoringCycle() {
    setMonitorBusy(true); setError(""); setNotice("")
    try {
      const res = await fetch("/api/cron/ai-marketing-director", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Ошибка запуска: ${res.status}`)
      if (data.skipped) {
        setNotice("Ежедневный цикл уже запускался сегодня. Повторный запуск предотвращён.")
      } else if (data.historySaved === false) {
        setNotice("Проверки завершены, но историю запуска не удалось сохранить. Проверьте доступность Redis.")
      } else {
        const checks = Array.isArray(data.results) ? data.results.filter((item: { status?: string }) => item.status === "completed").length : 0
        const outcomes = Array.isArray(data.sourceTasks) ? data.sourceTasks : []
        const verified = outcomes.filter((item: { outcome?: string }) => ["created_and_verified", "retried_verified"].includes(item.outcome || "")).length
        const unresolved = Number(data.unresolvedSourceTaskCount || 0)
        const seoTasks = Number(data.seoIssueTasksCreated || 0)
        const seoTaskWarning = data.seoIssueTaskCreationFailed ? " Не удалось сохранить часть SEO-задач; цикл требует внимания." : ""
        setNotice(`Цикл завершён: ${checks}/3 аналитических проверок; создано SEO-задач: ${seoTasks}; повторных проверок подтверждено: ${verified}; нерешённых проблем: ${unresolved}.${seoTaskWarning}`)
      }
      await Promise.all([loadTasks(), loadRuns(), loadSourceHealth()])
      if (selected) await loadAudit(selected)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось запустить мониторинг")
    } finally {
      setMonitorBusy(false)
    }
  }

  async function changeTask(task: AgentTask, action: "approve" | "cancel") {
    const prompt = action === "approve"
      ? "Согласовать эту задачу? Это только зафиксирует разрешение. Никаких действий на сайте, в рекламе или во внешних сервисах запущено не будет."
      : "Отменить эту задачу?"
    if (!window.confirm(prompt)) return
    setBusy(true); setError(""); setNotice("")
    try {
      const res = await fetch("/api/admin/ai/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: task.id, action }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Не удалось обновить задачу")
      setNotice(action === "approve" ? "Согласование сохранено. Исполнение отключено." : "Задача отменена.")
      await loadTasks()
      if (selected) await loadAudit(selected)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось обновить задачу")
    } finally {
      setBusy(false)
    }
  }

  async function checkTechnicalPR(task: AgentTask) {
    setCiBusy(true); setError(""); setNotice("")
    try {
      const res = await fetch(`/api/admin/ai/tasks/prepare?taskId=${encodeURIComponent(task.id)}`, { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Не удалось получить состояние CI")
      const checks = data.checks as TechnicalPRChecks
      const checkedAt = typeof data.checkedAt === "string" ? data.checkedAt : new Date().toISOString()
      setCiCheck({ taskId: task.id, checks, checkedAt })
      const message = checks.state === "success" ? "Все проверки GitHub Actions завершились успешно."
        : checks.state === "failure" ? `GitHub Actions завершился с ошибками: ${checks.failed}.`
        : checks.state === "pending" ? `GitHub Actions ещё выполняется: завершено ${checks.completed} из ${checks.total}.`
        : "GitHub пока не вернул результаты CI."
      setNotice(message)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось получить состояние CI")
    } finally {
      setCiBusy(false)
    }
  }

  async function prepareTechnicalPR(task: AgentTask) {
    if (!window.confirm("Подготовить изменение только целевого файла в отдельной ветке GitHub и открыть Draft PR? Слияния, деплоя и изменений production не будет.")) return
    setBusy(true); setError(""); setNotice("")
    try {
      const res = await fetch("/api/admin/ai/tasks/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: task.id }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Не удалось подготовить Draft PR")
      const url = typeof data.pullRequest?.url === "string" ? data.pullRequest.url : ""
      setNotice(url ? `Draft PR создан: ${url}. Production не изменён.` : (data.warning || "Draft PR создан. Проверьте GitHub."))
      await loadTasks()
      if (selected) await loadAudit(selected)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось подготовить Draft PR")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/admin/business-director" className="text-sm text-spruce hover:underline">← В AI Business Director</Link>
          <h1 className="mt-2 font-serif text-3xl text-pine">Задачи и журнал директора</h1>
          <p className="mt-1 text-sm text-ink/60">Внутренний список задач директора и журнал решений.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => void runMonitoringCycle()} disabled={monitorBusy || busy}
            className="bg-pine px-4 py-2 text-sm font-medium text-white hover:bg-spruce disabled:opacity-50">
            {monitorBusy ? "Проверяем…" : "Запустить мониторинг"}
          </button>
          <button onClick={() => { void loadTasks(); void loadRuns(); void loadSourceHealth(); if (selected) void loadAudit(selected) }} disabled={loading || busy || monitorBusy}
            className="border border-pine/20 px-4 py-2 text-sm text-pine hover:bg-sage/30 disabled:opacity-50">
            Обновить
          </button>
        </div>
      </div>

      <div className="mb-6 rounded-sm border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <strong>Границы автоматизации:</strong> мониторинг выполняет только read-only проверки. {githubConfigured ? "GitHub подключён: после отдельного согласования директор может подготовить изменение одного разрешённого файла в новой ветке и открыть Draft PR." : "GitHub-интеграция для создания Draft PR пока не настроена; добавьте серверные переменные AI_AGENT_GITHUB_TOKEN, AI_AGENT_GITHUB_REPOSITORY и AI_AGENT_GITHUB_BASE_BRANCH."} ИИ не сливает PR, не запускает деплой и не меняет production. Медицинский контент, платежи, бронирования, авторизация и админ-разделы исключены.
      </div>

      <section className="mb-7 rounded-sm border border-pine/10 bg-white p-4" aria-label="Качество источников данных">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-xl text-pine">Состояние источников данных</h2>
            <p className="mt-1 text-xs text-ink/50">Успешный запрос не означает свежесть или полноту данных.</p>
          </div>
          <div className="text-xs text-ink/45">
            {sourceHealthAt ? `Проверено ${date(sourceHealthAt)}` : "Состояние не загружено"}
          </div>
        </div>
        {sourceHealthLoading ? <p className="mt-3 text-sm text-ink/50">Проверяем источники…</p> :
          sourceHealth.length === 0 ? <p className="mt-3 text-sm text-ink/50">Нет доступных сведений о качестве источников.</p> :
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {sourceHealth.map(source => {
              const yesNo = (value: boolean | null) => value === true ? "Да" : value === false ? "Нет" : "Неизвестно"
              const status = source.status === "ok" ? "Запрос успешен" : source.status === "partial" ? "Частичные данные" : source.status === "empty" ? "Пустой ответ" : source.status === "error" ? "Ошибка" : source.status === "not-configured" ? "Не настроен" : source.status
              return (
                <article key={source.id} className="rounded-sm border border-pine/10 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-medium text-pine">{source.label}</h3>
                    <span className="text-xs text-ink/55">{status}</span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-ink/60">
                    <span>Настроен: {yesNo(source.configured)}</span>
                    <span>Запрос: {yesNo(source.requestSucceeded)}</span>
                    <span>Данные получены: {yesNo(source.dataReceived)}</span>
                    <span>Свежесть: {source.fresh === true ? "Подтверждена" : source.fresh === false ? "Не свежие" : "Неизвестна"}</span>
                    <span>Полнота: {source.complete === true ? "Подтверждена" : source.complete === false ? "Неполные / не подтверждены" : "Неизвестна"}</span>
                  </div>
                  {source.details?.length > 0 && <p className="mt-2 text-xs leading-relaxed text-ink/50">{source.details.join(" ")}</p>}
                </article>
              )
            })}
          </div>
        }
      </section>

      {error && <div role="alert" className="mb-4 rounded-sm border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {notice && <div role="status" className="mb-4 rounded-sm border border-sage bg-sage/20 p-3 text-sm text-pine">{notice}</div>}

      <section className="mb-7 rounded-sm border border-pine/10 bg-white p-4" aria-label="История запусков мониторинга">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-xl text-pine">История мониторинга</h2>
          <span className="text-xs text-ink/45">Хранение до 90 дней · последние 50 запусков</span>
        </div>
        {runsLoading ? <p className="mt-3 text-sm text-ink/50">Загрузка истории…</p> :
          runs.length === 0 ? <p className="mt-3 text-sm text-ink/50">Запусков пока нет. История появится после первого завершённого цикла.</p> :
          <ol className="mt-3 divide-y divide-pine/10">
            {runs.map(run => (
              <li key={run.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <div>
                  <p className="text-sm font-medium text-pine">
                    {new Date(run.finishedAt).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })}
                    <span className="ml-2 text-xs font-normal text-ink/50">{run.trigger === "manual" ? "Ручной запуск" : "Автоматический запуск"}</span>
                  </p>
                  <p className="mt-1 text-xs text-ink/55">
                    Проверки: {run.checks.filter(item => item.status === "completed").length}/3 · SEO-задач создано: {run.seoIssueTasksCreated || 0} · подтверждено источников: {run.verifiedSourceCount} · нерешённых: {run.unresolvedSourceTaskCount}
                  </p>
                </div>
                <span className={run.status === "completed" ? "text-xs text-pine" : "text-xs text-amber-800"}>
                  {run.status === "completed" ? "Завершён" : "Требует внимания"}
                </span>
              </li>
            ))}
          </ol>
        }
      </section>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="text-sm text-ink/70" htmlFor="task-filter">Показать:</label>
        <select id="task-filter" value={filter} onChange={e => setFilter(e.target.value as "all" | TaskStatus)}
          className="border border-pine/15 bg-white px-3 py-2 text-sm text-ink">
          <option value="all">Все задачи ({tasks.length})</option>
          <option value="awaiting_approval">Ожидают согласования ({pendingCount})</option>
          <option value="proposed">Предложенные</option>
          <option value="approved">Согласованные</option>
          <option value="running">Выполняются</option>
          <option value="completed">Завершённые</option>
          <option value="failed">С ошибкой</option>
          <option value="cancelled">Отменённые</option>
        </select>
      </div>

      {loading ? <p className="py-10 text-sm text-ink/50">Загрузка задач…</p> :
        filtered.length === 0 ? (
          <div className="rounded-sm border border-pine/10 bg-white p-8 text-center">
            <p className="font-serif text-xl text-pine">Пока нет задач</p>
            <p className="mt-2 text-sm text-ink/55">Когда директор предложит внутреннюю задачу или запросит согласование, она появится здесь.</p>
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,.85fr)]">
            <section className="space-y-3" aria-label="Список задач">
              {filtered.map(task => (
                <button key={task.id} onClick={() => setSelected(task.id)}
                  className={`w-full rounded-sm border bg-white p-4 text-left transition-colors hover:border-gold/60 ${selected === task.id ? "border-gold shadow-sm" : "border-pine/10"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className="font-medium text-pine">{task.title}</h2>
                    <span className="text-xs text-ink/55">{STATUS[task.status]}</span>
                  </div>
                  <p className="mt-2 line-clamp-2 text-sm text-ink/65">{task.description}</p>
                  <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink/45">
                    <span>{RISK[task.risk]}</span><span>·</span><span>{task.createdBy === "ai" ? "AI Business Director" : task.createdBy === "system" ? "Автомониторинг" : "Администратор"}</span><span>·</span><span>{date(task.createdAt)}</span>
                  </div>
                </button>
              ))}
            </section>

            <aside className="rounded-sm border border-pine/10 bg-white p-5" aria-label="Детали задачи">
              {active ? (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-serif text-xl text-pine">{active.title}</h2>
                    <button onClick={() => setSelected(null)} className="text-xs text-ink/45 hover:text-ink">Закрыть</button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-sage/40 px-2.5 py-1 text-pine">{STATUS[active.status]}</span>
                    <span className="rounded-full bg-porcelain px-2.5 py-1 text-ink/70">{RISK[active.risk]}</span>
                  </div>
                  <dl className="mt-5 space-y-4 text-sm">
                    <div><dt className="text-xs text-ink/45">Описание</dt><dd className="mt-1 whitespace-pre-wrap text-ink/80">{active.description}</dd></div>
                    <div><dt className="text-xs text-ink/45">Основание</dt><dd className="mt-1 whitespace-pre-wrap text-ink/80">{active.rationale}</dd></div>
                    <div><dt className="text-xs text-ink/45">Создана</dt><dd className="mt-1 text-ink/80">{date(active.createdAt)}</dd></div>
                    {active.approval?.approvedAt && <div><dt className="text-xs text-ink/45">Согласована</dt><dd className="mt-1 text-ink/80">{date(active.approval.approvedAt)}</dd></div>}
                    {active.tool && <div><dt className="text-xs text-ink/45">Инструмент</dt><dd className="mt-1 text-ink/80">{active.tool.name} · период {active.tool.input.period}</dd></div>}
                    {active.proposal && <>
                      <div><dt className="text-xs text-ink/45">Техническое предложение</dt><dd className="mt-1 text-ink/80">{active.proposal.category} · <code>{active.proposal.targetPath}</code></dd></div>
                      <div><dt className="text-xs text-ink/45">Предлагаемое изменение</dt><dd className="mt-1 whitespace-pre-wrap text-ink/80">{active.proposal.changeSummary}</dd></div>
                      <div><dt className="text-xs text-ink/45">Ожидаемый эффект (гипотеза)</dt><dd className="mt-1 whitespace-pre-wrap text-ink/80">{active.proposal.expectedImpact}</dd></div>
                      {active.proposal.evidence.length > 0 && <div><dt className="text-xs text-ink/45">Основания</dt><dd className="mt-1 whitespace-pre-wrap text-ink/80">{active.proposal.evidence.join("\n")}</dd></div>}
                    </>}
                    {active.verificationSourceId && <div><dt className="text-xs text-ink/45">Контрольный источник</dt><dd className="mt-1 text-ink/80">{active.verificationSourceId}</dd></div>}
                    {active.attempts !== undefined && (active.tool || active.proposal) && <div><dt className="text-xs text-ink/45">Попытки выполнения</dt><dd className="mt-1 text-ink/80">{active.attempts} из 3</dd></div>}
                    {active.resultSummary && <div><dt className="text-xs text-ink/45">Результат</dt><dd className="mt-1 break-words text-ink/80">{active.resultSummary.match(/https:\/\/github\.com\/[^\s]+/)?.[0] ? <a href={active.resultSummary.match(/https:\/\/github\.com\/[^\s]+/)![0]} target="_blank" rel="noreferrer" className="text-spruce underline">Открыть Draft PR на GitHub</a> : active.resultSummary}</dd></div>}
                    {ciCheck?.taskId === active.id && <div className="rounded-sm border border-pine/10 bg-porcelain p-3">
                      <p className="text-xs font-medium text-pine">CI GitHub Actions: {ciCheck.checks.state === "success" ? "успешно" : ciCheck.checks.state === "failure" ? "ошибки" : ciCheck.checks.state === "pending" ? "выполняется" : "проверки не найдены"}</p>
                      <p className="mt-1 text-xs text-ink/60">Завершено {ciCheck.checks.completed} из {ciCheck.checks.total} · ошибок: {ciCheck.checks.failed} · проверено {date(ciCheck.checkedAt)}</p>
                      {ciCheck.checks.checks.length > 0 && <ul className="mt-2 space-y-1">
                        {ciCheck.checks.checks.slice(0, 8).map((check, index) => <li key={check.name + index} className="text-xs text-ink/65">{check.name}: {check.status === "completed" ? (check.conclusion || "завершено") : "выполняется"}</li>)}
                      </ul>}
                    </div>}
                    {active.status === "failed" && active.verificationSourceId && (active.attempts || 0) < 3 && <div className="rounded-sm bg-amber-50 p-3 text-xs text-amber-900">Проблема пока не устранена. Повторная read-only проверка будет предпринята в следующем ежедневном цикле, не более трёх попыток.</div>}
                    {active.status === "failed" && active.verificationSourceId && (active.attempts || 0) >= 3 && <div className="rounded-sm bg-red-50 p-3 text-xs text-red-800">Автоматические попытки исчерпаны. Требуется проверка администратором.</div>}
                  </dl>

                  {active.status === "completed" && active.proposal && active.resultSummary?.includes("Draft PR #") && (
                    <div className="mt-6 border-t border-pine/10 pt-4">
                      <button disabled={ciBusy} onClick={() => void checkTechnicalPR(active)}
                        className="border border-pine/20 px-4 py-2 text-sm text-pine hover:bg-sage/30 disabled:opacity-50">
                        {ciBusy ? "Проверяем CI…" : "Проверить CI GitHub Actions"}
                      </button>
                    </div>
                  )}

                  {(active.status === "approved" && active.proposal || active.status === "failed" && active.proposal && Boolean(active.approval?.approvedAt) && (active.attempts || 0) < 3) && (
                    <div className="mt-6 border-t border-pine/10 pt-4">
                      <button disabled={busy} onClick={() => void prepareTechnicalPR(active)}
                        className="bg-pine px-4 py-2 text-sm font-medium text-white hover:bg-spruce disabled:opacity-50">
                        {busy ? "Готовим Draft PR…" : active.status === "failed" ? "Повторить подготовку PR" : "Подготовить Draft PR"}
                      </button>
                      <p className="mt-2 text-xs text-ink/50">Будет изменён только один разрешённый файл. После создания PR его проверит GitHub Actions; слияние остаётся ручным.</p>
                    </div>
                  )}

                  {(active.status === "awaiting_approval" || active.status === "proposed") && (
                    <div className="mt-6 flex flex-wrap gap-2 border-t border-pine/10 pt-4">
                      {active.status === "awaiting_approval" && (
                        <button disabled={busy} onClick={() => void changeTask(active, "approve")}
                          className="bg-pine px-4 py-2 text-sm font-medium text-white hover:bg-spruce disabled:opacity-50">Согласовать</button>
                      )}
                      <button disabled={busy} onClick={() => void changeTask(active, "cancel")}
                        className="border border-red-200 px-4 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">Отменить</button>
                    </div>
                  )}

                  <div className="mt-6 border-t border-pine/10 pt-4">
                    <h3 className="font-medium text-pine">История изменений</h3>
                    {audit.length === 0 ? <p className="mt-2 text-xs text-ink/45">История пока пуста.</p> : (
                      <ol className="mt-3 space-y-3">
                        {audit.map(entry => (
                          <li key={entry.id} className="border-l-2 border-sage pl-3">
                            <p className="text-sm text-ink/80">{EVENT[entry.event] || entry.event}</p>
                            <p className="mt-0.5 text-xs text-ink/45">{date(entry.timestamp)} · {entry.actor === "ai" ? "ИИ" : entry.actor === "admin" ? "Администратор" : "Система"}</p>
                            <p className="mt-1 text-xs text-ink/60">{entry.summary}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </>
              ) : (
                <div className="py-10 text-center text-sm text-ink/45">Выберите задачу, чтобы увидеть детали и историю.</div>
              )}
            </aside>
          </div>
        )
      }
    </div>
  )
}
