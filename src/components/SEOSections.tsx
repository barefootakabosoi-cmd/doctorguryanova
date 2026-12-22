import Link from "next/link";

const diseases = [
  { label: "Головные боли и мигрени", href: "/nevrologiya" },
  { label: "Общая слабость и утомляемость", href: "/nevrologiya" },
  { label: "Боли в спине и шее", href: "/nevrologiya" },
  { label: "Депрессия и тревожные расстройства", href: "/nevrologiya" },
  { label: "Недостаток энергии и снижение работоспособности", href: "/nevrologiya" },
  { label: "Анемия и связанные с ней симптомы", href: "/nevrologiya" },
  { label: "Нарушения сна и хроническая усталость", href: "/nevrologiya" },
  { label: "Другие жалобы неврологического характера", href: "/nevrologiya" },
];

export default function SEOSections() {
  return (
    <section className="bg-white px-6 py-20">
      <div className="mx-auto max-w-5xl">
        <h2 className="font-serif text-3xl text-pine">С какими симптомами можно обратиться</h2>
        <div className="mt-8 grid grid-cols-1 gap-x-12 md:grid-cols-2">
          {diseases.map((d) => (
            <Link key={d.label} href={d.href} className="flex items-center gap-3 border-t border-pine/15 py-4 text-ink/75 transition-colors hover:text-pine">
              <span className="h-1.5 w-1.5 rounded-full bg-gold" />
              <span>{d.label}</span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
