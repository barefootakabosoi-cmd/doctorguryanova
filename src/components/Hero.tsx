import Image from "next/image";
import Link from "next/link";

const credentials = [
  ["49 лет", "клинической практики"],
  ["Высшая категория", "квалификация врача"],
  ["1-й МГМУ", "им. И. М. Сеченова"],
  ["Онлайн", "из любой точки мира"],
];

export default function Hero() {
  return (
    <section className="overflow-hidden border-b border-pine/10 bg-porcelain">
      <div className="mx-auto grid max-w-7xl lg:min-h-[680px] lg:grid-cols-[1.08fr_.92fr]">
        <div className="flex items-center px-6 py-14 sm:px-10 lg:px-14 lg:py-20">
          <div className="max-w-2xl">
            <p className="mb-3 text-sm font-semibold tracking-wide text-spruce animate-fade-up">Врач-невролог, рефлексотерапевт</p>
            <h1 className="font-serif text-4xl leading-[1.08] tracking-tight text-pine sm:text-5xl lg:text-6xl animate-fade-up" style={{ animationDelay: "0.1s" }}>
              Валентина Андреевна Гурьянова
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-8 text-ink/70 animate-fade-up" style={{ animationDelay: "0.2s" }}>
              Онлайн-консультация опытного врача-невролога. Разберём симптомы, результаты обследований и медицинские заключения. Вы получите понятное объяснение ситуации и план дальнейших действий.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row animate-fade-up" style={{ animationDelay: "0.3s" }}>
              <Link href="/#booking" className="inline-flex items-center justify-center bg-pine px-7 py-4 text-base font-semibold text-white transition-all duration-300 hover:bg-spruce hover:shadow-lg hover:shadow-pine/20 active:scale-[0.98]">
                Выбрать время приёма
              </Link>
              <a href="#about" className="inline-flex items-center justify-center border border-pine/25 px-7 py-4 text-base font-medium text-pine transition-all duration-300 hover:border-pine hover:bg-white/60">
                Познакомиться с врачом
              </a>
            </div>
            <p className="mt-5 text-sm leading-6 text-ink/65 animate-fade-up" style={{ animationDelay: "0.4s" }}>
              Консультация проходит в браузере — устанавливать приложение не нужно.
            </p>
          </div>
        </div>
        <div className="relative flex items-end justify-center bg-sage px-8 pt-8 sm:px-16 lg:px-10 lg:pt-14">
          <div className="w-full max-w-[470px] overflow-hidden rounded-t-[220px] border-x border-t border-white/70 bg-white/45 animate-scale-in">
            <Image src="/images/doctor-about.jpg" alt="Врач-невролог Гурьянова Валентина Андреевна" width={600} height={800} priority className="h-auto w-full object-contain" />
          </div>
          <p className="absolute bottom-5 right-5 hidden bg-porcelain px-4 py-3 text-sm text-pine shadow-sm sm:block">Врач-невролог · рефлексотерапевт</p>
        </div>
      </div>
      <div className="border-t border-pine/10 bg-white">
        <div className="mx-auto grid max-w-7xl grid-cols-2 px-6 sm:px-10 lg:grid-cols-4 lg:px-14 animate-stagger">
          {credentials.map(([value, label]) => (
            <div key={value} className="border-b border-pine/10 py-6 pr-4 odd:border-r lg:border-b-0 lg:border-r lg:px-6 lg:py-7 lg:first:pl-0 lg:last:border-r-0">
              <p className="font-serif text-xl text-pine">{value}</p>
              <p className="mt-1 text-sm text-ink/65">{label}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
