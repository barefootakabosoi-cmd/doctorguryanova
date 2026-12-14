import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";

export const metadata: Metadata = {
  title: "Рефлексотерапия (иглоукалывание)",
  description: "Консультация рефлексотерапевта с 49-летним стажем. Показания к иглоукалыванию, обучение точечному массажу. Запись на онлайн-приём.",
  alternates: { canonical: "/refleksoterapiya" },
  openGraph: { title: "Рефлексотерапия (иглоукалывание)", description: "Консультация рефлексотерапевта с 49-летним стажем. Показания к иглоукалыванию, обучение точечному массажу. Запись на онлайн-приём.", type: "website", url: "/refleksoterapiya", siteName: "Доктор Гурьянова", locale: "ru_RU", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
};

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <>
      <Navbar />
      <main className="bg-porcelain py-14 sm:py-20">
        <div className="mx-auto max-w-6xl px-6">
          <header className="max-w-4xl border-l-4 border-gold pl-6 sm:pl-10">
            <p className="text-sm font-semibold text-spruce">Иглоукалывание и акупрессура</p>
            <h1 className="mt-4 font-serif text-4xl leading-tight text-pine sm:text-5xl">Рефлексотерапия</h1>
            <p className="mt-5 max-w-2xl text-lg leading-8 text-ink/65">Индивидуальная оценка показаний и понятные рекомендации опытного врача.</p>
          </header>
          <div className="mt-14 grid gap-10 md:grid-cols-[190px_1fr]">
            <aside className="h-fit border-t border-pine/20 pt-4 text-sm leading-7 text-ink/65">На онлайн-встрече можно обсудить показания к процедуре и освоить безопасные приёмы самомассажа.</aside>
            <div>
              <article className="prose prose-lg prose-slate max-w-none bg-white p-7 prose-headings:font-serif prose-headings:text-pine prose-p:leading-8 sm:p-10">
                <div dangerouslySetInnerHTML={{ __html: '<p>Рефлексотерапия (акупунктура, иглоукалывание) — метод воздействия на биологически активные точки организма. Он применяется в неврологии как часть комплексного подхода при некоторых болевых синдромах.</p><h2>Когда обсуждают рефлексотерапию</h2><ul><li><strong>Болевые синдромы:</strong> мигрень, головная боль напряжения, боли в спине и шее.</li><li><strong>Заболевания позвоночника:</strong> остеохондроз, радикулопатии.</li><li><strong>Сопутствующие нарушения:</strong> нарушения сна и повышенное мышечное напряжение.</li></ul><h2>Онлайн-консультация по рефлексотерапии</h2><p>На онлайн-приёме врач оценит вашу ситуацию и расскажет, уместен ли этот метод. При отсутствии противопоказаний врач может показать техники точечного массажа (акупрессуры) для самостоятельного применения.</p>' }} />
              </article>
              <ServiceCta title="Узнать, подходит ли вам рефлексотерапия" serviceId="reflex" />
              <ServiceFaq serviceName="Рефлексотерапии" />
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
