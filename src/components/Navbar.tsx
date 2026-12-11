import Link from "next/link";

export default function Navbar() {
  return (
    <header className="sticky top-0 z-50 border-b border-pine/10 bg-porcelain/95 backdrop-blur-md">
      <nav className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <Link href="/" className="whitespace-nowrap font-serif text-sm sm:text-lg lg:text-xl text-pine">
          Гурьянова <span className="text-gold-dark">В.А.</span>
        </Link>

        <div className="hidden items-center gap-5 text-sm font-medium text-ink/65 xl:flex">
          <Link href="/nevrologiya" className="hover:text-pine">Неврология</Link>
          <Link href="/refleksoterapiya" className="hover:text-pine">Рефлексотерапия</Link>
          <Link href="/girudoterapiya" className="hover:text-pine">Гирудотерапия</Link>
          <Link href="/osteopatiya" className="hover:text-pine">Остеопатия</Link>
          <Link href="/manualnaya-terapiya" className="hover:text-pine">Мануальная терапия</Link>
          <Link href="/blog" className="hover:text-pine">Блог</Link>
        </div>

        <div className="flex items-center gap-4"><Link href="/blog" className="text-sm font-medium text-pine xl:hidden">Блог</Link><a href="/#booking" className="whitespace-nowrap bg-pine px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-spruce sm:px-5">Записаться</a></div>
      </nav>
    </header>
  );
}
