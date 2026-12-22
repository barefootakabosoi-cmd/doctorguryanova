import Link from "next/link";

export default function Footer() {
  return (
    <footer className="bg-pine text-white/60">
      <div className="mx-auto grid max-w-7xl gap-8 px-6 py-14 md:grid-cols-3">
        <div>
          <h3 className="font-serif text-xl text-white">Гурьянова В.А.</h3>
          <p className="mt-2 text-sm leading-6">Врач-невролог, рефлексотерапевт. 49 лет практики. Онлайн-консультации.</p>
        </div>
        <div>
          <h4 className="mb-4 font-serif text-lg text-gold">Навигация</h4>
          <ul className="space-y-3 text-sm">
            <li><Link href="/nevrologiya" className="transition-colors hover:text-gold">Неврология</Link></li>
            <li><Link href="/refleksoterapiya" className="transition-colors hover:text-gold">Рефлексотерапия</Link></li>
            <li><Link href="/integrativnaya-meditsina" className="transition-colors hover:text-gold">Интегративная медицина</Link></li>
            <li><Link href="/blog" className="transition-colors hover:text-gold">Блог</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="mb-4 font-serif text-lg text-gold">Контакты</h4>
          <ul className="space-y-3 text-sm">
            <li>Телефон: <a href="tel:+79959204053" className="transition-colors hover:text-gold">+7 (995) 920-40-53</a></li>
            <li>Email: <a href="mailto:info@doctorguryanova.ru" className="transition-colors hover:text-gold">info@doctorguryanova.ru</a></li>
            <li><Link href="/privacy" className="transition-colors hover:text-gold">Политика конфиденциальности</Link></li>
            <li><Link href="/requisites" className="transition-colors hover:text-gold">Реквизиты</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10 py-6 text-center text-xs text-white/40">
        © {new Date().getFullYear()} doctorguryanova.ru. Все права защищены.
      </div>
    </footer>
  );
}
