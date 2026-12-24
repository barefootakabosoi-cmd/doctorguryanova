"use client"

import Link from "next/link";

const sections = [
  { title: "Расписание", desc: "Управление графиком приёма", href: "/admin/schedule", icon: "📅" },
  { title: "Обращения", desc: "Заявки на запись к врачу", href: "/admin/requests", icon: "📋" },
  { title: "Материалы", desc: "Статьи блога: черновики и опубликованные", href: "/admin/content", icon: "✍️" },
  { title: "Маркетинг", desc: "Аналитика, SEO и реклама", href: "/admin/marketing", icon: "📊" },
  { title: "AI Business Director", desc: "Стратегия, источники данных, предложения и контроль действий", href: "/admin/business-director", icon: "🧭" },
  { title: "ИИ-маркетолог", desc: "Интеллектуальный помощник по маркетингу", href: "/admin/ai/chat", icon: "🤖" },
  { title: "Задачи ИИ", desc: "План задач, согласования и журнал решений", href: "/admin/ai/tasks", icon: "🗂️" },
  { title: "Настройки ИИ", desc: "Подключение AI-провайдера и управление ключами", href: "/admin/ai", icon: "⚙️" },
];

export default function AdminPage() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="mb-2 font-serif text-4xl text-pine">Панель управления</h1>
      <p className="mb-10 text-ink/65">Гурьянова В.А. — административная панель</p>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        {sections.map((section) => (
          <Link
            key={section.href}
            href={section.href}
            className="block rounded-xl border border-pine/15 bg-white p-6 transition hover:border-gold/40 hover:shadow-md active:scale-[0.98]"
          >
            <div className="mb-3 text-3xl">{section.icon}</div>
            <h2 className="mb-1 text-xl font-semibold text-pine">{section.title}</h2>
            <p className="text-sm text-ink/55">{section.desc}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
