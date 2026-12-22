"use client"

import Link from "next/link";

const sections = [
  { title: "Расписание", desc: "Управление графиком приёма", href: "/admin/schedule", icon: "📅" },
  { title: "Обращения", desc: "Заявки на запись к врачу", href: "/admin/requests", icon: "📋" },
  { title: "Материалы", desc: "Статьи блога: черновики и опубликованные", href: "/admin/content", icon: "✍️" },
  { title: "Маркетинг", desc: "Аналитика, SEO и реклама", href: "/admin/marketing", icon: "📊" },
  { title: "ИИ-маркетолог", desc: "Интеллектуальный помощник по маркетингу", href: "/admin/ai/chat", icon: "🤖" },
  { title: "Задачи ИИ", desc: "План задач, согласования и журнал решений", href: "/admin/ai/tasks", icon: "🗂️" },
  { title: "Настройки ИИ", desc: "Подключение AI-провайдера и управление ключами", href: "/admin/ai", icon: "⚙️" },
];

export default function AdminPage() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="font-serif text-4xl text-pine mb-2">Панель управления</h1>
      <p className="text-ink/65 mb-10">Гурьянова В.А. — административная панель</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        {sections.map((s) => (
          <Link key={s.href} href={s.href}
            className="block rounded-xl border border-pine/15 bg-white p-6 transition hover:shadow-md hover:border-gold/40 active:scale-[0.98]">
            <div className="text-3xl mb-3">{s.icon}</div>
            <h2 className="text-xl font-semibold text-pine mb-1">{s.title}</h2>
            <p className="text-sm text-ink/55">{s.desc}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
