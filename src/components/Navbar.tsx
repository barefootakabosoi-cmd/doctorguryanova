"use client";

import Link from "next/link";
import { useState, useEffect, useCallback } from "react";

const NAV_LINKS = [
  { href: "/nevrologiya", label: "Неврология" },
  { href: "/refleksoterapiya", label: "Рефлексотерапия" },
  { href: "/girudoterapiya", label: "Гирудотерапия" },
  { href: "/osteopatiya", label: "Остеопатия" },
  { href: "/manualnaya-terapiya", label: "Мануальная терапия" },
  { href: "/blog", label: "Блог" },
];

const MENU_ID = "mobile-menu";

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false);

  const close = useCallback(() => setMenuOpen(false), []);

  useEffect(() => {
    if (!menuOpen) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [menuOpen, close]);

  return (
    <header className="sticky top-0 z-50 border-b border-pine/10 bg-porcelain/95 backdrop-blur-md">
      <nav className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <Link href="/" className="whitespace-nowrap font-serif text-sm sm:text-lg lg:text-xl text-pine">
          Гурьянова <span className="text-gold-dark">В.А.</span>
        </Link>

        <div className="hidden items-center gap-5 text-sm font-medium text-ink/65 xl:flex">
          {NAV_LINKS.map(link => (
            <Link key={link.href} href={link.href} className="hover:text-pine">{link.label}</Link>
          ))}
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            aria-label={menuOpen ? "Закрыть меню" : "Открыть меню"}
            aria-expanded={menuOpen}
            aria-controls={MENU_ID}
            onClick={() => setMenuOpen(prev => !prev)}
            className="flex shrink-0 items-center justify-center rounded-md p-1.5 text-pine transition-colors hover:bg-sage xl:hidden"
          >
            <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              {menuOpen
                ? <path d="M6 18L18 6M6 6l12 12" />
                : <path d="M4 6h16M4 12h16M4 18h16" />}
            </svg>
          </button>

          <Link
            href="/#booking"
            className="whitespace-nowrap bg-pine px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-spruce sm:px-5"
          >
            Записаться
          </Link>
        </div>
      </nav>

      {menuOpen && (
        <div
          id={MENU_ID}
          role="dialog"
          aria-label="Меню навигации"
          className="absolute left-0 right-0 top-full z-50 border-b border-pine/10 bg-porcelain px-4 pb-6 pt-2 shadow-xl xl:hidden"
          onClick={close}
        >
          <div className="flex flex-col gap-1" onClick={event => event.stopPropagation()}>
            {NAV_LINKS.map(link => (
              <Link
                key={link.href}
                href={link.href}
                onClick={close}
                className="rounded-lg px-3 py-3 text-sm font-medium text-ink/65 transition-colors hover:bg-sage hover:text-pine"
              >
                {link.label}
              </Link>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}
