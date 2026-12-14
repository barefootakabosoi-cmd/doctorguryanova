"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useState } from "react"
import { cn } from "@/lib/utils"

const navItems = [
  { href: "/admin", label: "Все разделы" },
  { href: "/admin/schedule", label: "Расписание" },
  { href: "/admin/requests", label: "Обращения" },
  { href: "/admin/content", label: "Статьи блога" },
  { href: "/admin/marketing", label: "Обзор" },
  { href: "/admin/marketing/seo", label: "SEO" },
  { href: "/admin/marketing/queries", label: "Поисковые запросы" },
  { href: "/admin/marketing/pages", label: "Страницы" },
  { href: "/admin/marketing/content", label: "Контент" },
  { href: "/admin/marketing/ads", label: "Реклама" },
  { href: "/admin/marketing/conversions", label: "Обращения и конверсии" },
  { href: "/admin/marketing/geo", label: "GEO" },
  { href: "/admin/marketing/integrations", label: "Интеграции" },
  { href: "/admin/marketing/settings", label: "Настройки" },
]

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div className="min-h-screen bg-cream">
      {/* Mobile header with hamburger */}
      <div className="md:hidden flex items-center justify-between px-4 py-3 border-b border-sage bg-cream sticky top-0 z-30">
        <Link href="/admin/marketing" className="font-serif text-lg text-pine">
          Маркетинг
        </Link>
        <button
          onClick={() => setMenuOpen(!menuOpen)}
          className="p-1 text-ink/60 hover:text-ink focus-visible:outline-2 focus-visible:outline-gold"
          aria-label={menuOpen ? "Закрыть меню" : "Открыть меню"}
          aria-expanded={menuOpen}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
            {menuOpen ? (
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            ) : (
              <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            )}
          </svg>
        </button>
      </div>

      {/* Mobile drawer */}
      {menuOpen && (
        <>
          <div
            className="md:hidden fixed inset-0 z-20 bg-ink/20"
            onClick={() => setMenuOpen(false)}
          />
          <nav
            className="md:hidden fixed left-0 top-0 bottom-0 z-30 w-64 bg-cream border-r border-sage pt-4 overflow-y-auto"
            role="navigation"
            aria-label="Маркетинг — навигация"
          >
            <div className="px-4 pb-4 border-b border-sage mb-2">
              <Link href="/admin/marketing" className="font-serif text-lg text-pine" onClick={() => setMenuOpen(false)}>
                Маркетинг
              </Link>
            </div>
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className={cn(
                  "block px-4 py-2 text-sm border-l-2 transition-colors",
                  pathname === item.href
                    ? "border-pine text-pine font-medium bg-sage/30"
                    : "border-transparent text-ink/60 hover:text-ink hover:border-sage"
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </>
      )}

      {/* Desktop sidebar */}
      <aside className="hidden md:block fixed left-0 top-0 bottom-0 w-56 border-r border-sage bg-cream overflow-y-auto z-10">
        <div className="px-4 py-6 border-b border-sage mb-2">
          <Link href="/admin/marketing" className="font-serif text-lg text-pine">
            Маркетинг
          </Link>
        </div>
        <nav role="navigation" aria-label="Маркетинг — навигация">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "block px-4 py-2 text-sm border-l-2 transition-colors",
                pathname === item.href
                  ? "border-pine text-pine font-medium bg-sage/30"
                  : "border-transparent text-ink/60 hover:text-ink hover:border-sage"
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </aside>

      {/* Main content */}
      <main className="md:ml-56 min-h-screen">
        <div className="max-w-5xl px-4 md:px-8 py-6">{children}</div>
      </main>
    </div>
  )
}
