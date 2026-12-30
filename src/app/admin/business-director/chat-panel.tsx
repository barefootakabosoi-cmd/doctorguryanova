"use client";

import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";

type ChatMessage = { role: "user" | "assistant"; content: string };

const greeting: ChatMessage = {
  role: "assistant",
  content: "Я — AI Business Director. Могу обсуждать развитие бизнеса, маркетинг, экономику и приоритеты. Буду отделять факты от предположений и прямо говорить, если данных не хватает. Сведения о пациентах и медицинские вопросы здесь не обрабатываются.",
};

const starters = [
  "С чего разумнее начать рост бизнеса?",
  "Как увеличить число обращений без лишних расходов?",
  "На что сейчас стоит обратить внимание в экономике?",
];

const errors: Record<string, string> = {
  UNAUTHORIZED: "Сессия администратора не подтверждена. Обновите страницу и войдите снова.",
  OWNER_MEMBERSHIP_REQUIRED: "Для этого аккаунта не подтверждено членство владельца в Business Director.",
  TENANT_SELECTION_REQUIRED: "Сначала выберите бизнес-профиль.",
  BUSINESS_PROFILE_NOT_FOUND: "Сначала нужно заполнить Business Profile.",
  CHAT_NOT_CONFIGURED: "Не завершена настройка модели или подключения AI-провайдера. Проверьте выбранную модель и статус интеграции. Денежные лимиты необязательны и включаются только по вашему решению.",
  AI_BUDGET_NOT_APPROVED: "Запрос не отправлен: доступный AI-бюджет или разрешение на генерацию отсутствует. Расход не произведён.",
  AI_BUDGET_SETTLEMENT_PENDING: "Провайдер мог принять запрос, но учёт расхода не завершён. Не отправляйте тот же запрос повторно, пока не проверим журнал бюджета.",
  AI_PROVIDER_TIMEOUT: "Модель не ответила вовремя. Результат и расход требуют проверки перед повтором.",
  MEDICAL_DATA_NOT_ALLOWED: "Этот диалог предназначен для деловых вопросов. Не отправляйте сведения о пациентах, симптомы, диагнозы или медицинские документы.",
  CREDENTIAL_ACCESS_DENIED: "Нет подтверждённого доступа к ключу AI-провайдера.",
};

export default function BusinessDirectorChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([greeting]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, sending]);

  async function send(text = draft) {
    const content = text.trim();
    if (!content || sending) return;
    const next = [...messages, { role: "user" as const, content }];
    setMessages(next);
    setDraft("");
    setError(null);
    setSending(true);
    try {
      const response = await fetch("/api/admin/business-director/chat", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.filter((item, index) => index > 0 || item.role !== "assistant").slice(-12) }),
      });
      const data = await response.json() as { reply?: string; error?: string; diagnosticId?: string };
      if (!response.ok || !data.reply) {
        const known = errors[data.error ?? ""];
        const diagnostic = data.diagnosticId ? ` Код диагностики: ${data.diagnosticId}` : "";
        throw new Error(known ? known + diagnostic : "Не удалось получить ответ." + diagnostic + " Проверьте подключение и попробуйте позже.");
      }
      setMessages(current => [...current, { role: "assistant", content: data.reply! }]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось отправить сообщение.");
    } finally {
      setSending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-sage bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-sage bg-porcelain px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-medium text-spruce">AI Business Director</p>
          <h2 className="mt-1 font-serif text-2xl text-pine">Диалог с директором</h2>
          <p className="mt-1 text-sm leading-5 text-ink/55">Обсуждайте решения обычным языком. Ответы используют Business Profile и выбранную AI-модель. Денежные лимиты включаются владельцем отдельно.</p>
        </div>
        <button type="button" onClick={() => { setMessages([greeting]); setError(null); }}
          disabled={sending} className="w-fit rounded-full border border-pine px-4 py-2 text-xs text-pine transition hover:bg-sage disabled:opacity-50">
          Новый диалог
        </button>
      </div>

      <div className="max-h-[520px] min-h-[260px] space-y-4 overflow-y-auto px-4 py-5 sm:px-6" aria-live="polite">
        {messages.map((message, index) => (
          <div key={index} className={message.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <article className={message.role === "user"
              ? "max-w-[88%] rounded-2xl rounded-br-md bg-pine px-4 py-3 text-sm leading-6 text-white"
              : "max-w-[92%] rounded-2xl rounded-bl-md bg-porcelain px-4 py-3 text-sm leading-6 text-ink"}>
              <p className="mb-1 text-[10px] font-semibold tracking-wide opacity-60">{message.role === "user" ? "ВЫ" : "ДИРЕКТОР"}</p>
              <p className="whitespace-pre-wrap break-words">{message.content}</p>
            </article>
          </div>
        ))}
        {sending && <p className="text-sm text-ink/50" role="status">Директор анализирует запрос…</p>}
        <div ref={endRef} />
      </div>

      {messages.length === 1 && (
        <div className="flex flex-wrap gap-2 border-t border-sage px-4 py-3 sm:px-6">
          {starters.map(item => (
            <button key={item} type="button" onClick={() => void send(item)} disabled={sending}
              className="rounded-full border border-sage px-3 py-2 text-left text-xs text-pine transition hover:bg-sage disabled:opacity-50">
              {item}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={submit} className="border-t border-sage p-4 sm:px-6">
        {error && <p role="alert" className="mb-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm leading-5 text-amber-900">{error}</p>}
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Сообщение директору</span>
            <textarea value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={handleKeyDown}
              maxLength={4000} rows={2} placeholder="Напишите, что хотите обсудить…"
              className="max-h-40 min-h-[54px] w-full resize-y rounded-xl border border-sage bg-porcelain px-3 py-3 text-sm text-ink outline-none transition placeholder:text-ink/35 focus:border-spruce focus:ring-2 focus:ring-spruce/15"
              disabled={sending} />
          </label>
          <button type="submit" disabled={sending || !draft.trim()}
            className="rounded-xl bg-pine px-5 py-3 text-sm font-medium text-white transition hover:bg-spruce disabled:cursor-not-allowed disabled:opacity-45">
            {sending ? "…" : "Отправить"}
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-5 text-ink/45">
          Отправка сообщения запускает запрос к выбранному AI-провайдеру; тарификация зависит от условий провайдера. Денежные лимиты не обязательны. Каждое сообщение отправляется только по вашему действию. История этого диалога пока хранится только в открытой вкладке.
        </p>
      </form>
    </section>
  );
}
