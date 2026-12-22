import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "Гирудотерапия",
  description: "Онлайн-консультация по гирудотерапии. Оценка показаний и противопоказаний, подготовка к процедуре. Запись на приём.",
  alternates: { canonical: "/girudoterapiya" },
  openGraph: { title: "Гирудотерапия", description: "Онлайн-консультация по гирудотерапии. Оценка показаний и противопоказаний, подготовка к процедуре.", type: "website", url: "/girudoterapiya", siteName: "Доктор Гурьянова", locale: "ru_RU", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
};

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <>
      <Navbar />
      <main>
        <header className="bg-pine text-white">
          <div className="mx-auto max-w-6xl px-6 py-16 sm:py-20">
            <p className="text-sm font-semibold text-gold-light">Подготовка к процедуре</p>
            <h1 className="mt-4 max-w-3xl font-serif text-4xl leading-tight sm:text-5xl">Гирудотерапия</h1>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-white/70">Онлайн-консультация перед очной процедурой: показания, ограничения и план действий.</p>
          </div>
        </header>
        <div className="mx-auto grid max-w-6xl gap-12 px-6 py-14 lg:grid-cols-[1fr_340px]">
          <div>
            <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8">
              <div dangerouslySetInnerHTML={{ __html: '<p>Гирудотерапия — процедура с применением медицинских пиявок. Как и любая медицинская процедура, она требует предварительной оценки состояния пациента и учёта противопоказаний.</p><h2>Что важно обсудить до процедуры</h2><ul><li>Текущие заболевания, жалобы и ранее проведённое лечение.</li><li>Принимаемые лекарства, особенно средства, влияющие на свёртываемость крови.</li><li>Результаты анализов и обследований, если они есть.</li></ul><h2>Зачем нужна онлайн-консультация</h2><p>Постановка пиявок проводится очно. На видеоприёме врач поможет оценить целесообразность процедуры, расскажет о подготовке и определит, какие вопросы необходимо обсудить со специалистом перед очным визитом.</p>' }} />
            </article>
            <div className="lg:hidden"><ServiceCta title="Подготовиться к консультации гирудотерапевта" serviceId="girudo" /></div>
            <ServiceFaq serviceName="Гирудотерапии" />
          </div>
          <div className="hidden lg:block"><div className="sticky top-28"><ServiceCta title="Подготовиться к процедуре" serviceId="girudo" /><p className="px-2 text-sm leading-6 text-ink/65">Онлайн-консультация не заменяет очную медицинскую процедуру.</p></div></div>
        </div>
      </main>
      <Footer />
    </>
  );
}
