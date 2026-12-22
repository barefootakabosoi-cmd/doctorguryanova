import Link from "next/link";
import Reveal from "@/components/Reveal";

const symptoms = [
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
    <Reveal>
      <section className="bg-white px-6 py-20">
        <div className="mx-auto max-w-5xl">
          <h2 className="font-serif text-3xl text-pine accent-gold inline-block">
            С какими симптомами можно обратиться
          </h2>
          <div className="mt-10 grid grid-cols-1 gap-x-12 md:grid-cols-2">
            {symptoms.map((s) => (
              <Link
                key={s.label}
                href={s.href}
                className="group flex items-center gap-3 border-t border-pine/15 py-4 text-ink/75 transition-colors hover:text-pine"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gold transition-transform group-hover:scale-125" />
                <span className="transition-transform group-hover:translate-x-1">{s.label}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </Reveal>
  );
}
