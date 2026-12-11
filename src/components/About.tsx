import Image from "next/image";

const facts = ["Врач высшей категории", "49 лет клинической практики", "Онлайн-приём и расшифровка МРТ", "1-й МГМУ им. И. М. Сеченова"];

export default function About() {
  return (
    <section id="about" className="bg-white py-20 sm:py-24">
      <div className="mx-auto grid max-w-6xl gap-12 px-6 md:grid-cols-[1.15fr_.85fr] md:items-center">
        <div>
          <p className="mb-4 text-sm font-semibold text-spruce">Личный подход, а не конвейер</p>
          <h2 className="font-serif text-4xl leading-tight text-pine">О враче</h2>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-ink/75"><strong>Гурьянова Валентина Андреевна</strong> — врач-невролог высшей категории, рефлексотерапевт и гирудотерапевт. Окончила 1-й МГМУ им. И. М. Сеченова в 1977 году.</p>
          <p className="mt-4 max-w-2xl leading-7 text-ink/65">На консультации врач последовательно разбирает жалобы, историю заболевания и результаты обследований — без спешки и непонятной терминологии.</p>
          <ul className="mt-8 grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {facts.map((fact) => <li key={fact} className="border-t border-pine/15 pt-3 text-sm font-medium leading-6 text-pine">{fact}</li>)}
          </ul>
        </div>
        <div className="relative md:translate-y-8">
          <div className="absolute -left-4 -top-4 h-full w-full border border-gold/50" />
          <Image src="/images/doctor-hero.jpg" alt="Гурьянова Валентина Андреевна в кабинете" width={1920} height={1080} className="relative h-auto w-full object-contain" />
        </div>
      </div>
    </section>
  );
}
