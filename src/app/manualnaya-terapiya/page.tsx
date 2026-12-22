import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "Мануальная терапия",
  description: "Онлайн-консультация мануального терапевта. Разбор болей в спине и шее, мягкие техники самостоятельной работы. Запись на видеоприём.",
  alternates: { canonical: "/manualnaya-terapiya" },
  openGraph: { title: "Мануальная терапия", description: "Онлайн-консультация мануального терапевта. Разбор болей в спине и шее, мягкие техники самостоятельной работы. Запись на видеоприём.", type: "website", url: "/manualnaya-terapiya", siteName: "Доктор Гурьянова", locale: "ru_RU", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
};

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <>
      <Navbar />
      <main className="bg-porcelain">
        <div className="mx-auto max-w-6xl px-6 py-14 sm:py-20">
          <header className="border-t-8 border-pine bg-white px-7 py-10 sm:ml-12 sm:max-w-3xl sm:px-12 sm:py-14">
            <p className="text-sm font-semibold text-spruce">Боль в спине и шее</p>
            <h1 className="mt-4 font-serif text-4xl leading-tight text-pine sm:text-5xl">Мануальная терапия</h1>
            <p className="mt-5 text-lg leading-8 text-ink/65">Разбор симптомов и мягкие упражнения под наблюдением врача.</p>
          </header>
          <div className="mt-14 grid gap-10 md:grid-cols-[1fr_240px]">
            <div>
              <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8">
                <div dangerouslySetInnerHTML={{ __html: '<p>Мануальная терапия — метод работы с суставами и мягкими тканями. Выбор техник зависит от причины боли, состояния пациента и противопоказаний.</p><h2>Когда нужна оценка специалиста</h2><ul><li>Острая или повторяющаяся боль в пояснице.</li><li>Боль в шее, плечах, между лопатками.</li><li>Ограничение подвижности суставов.</li><li>Мышечное напряжение и дискомфорт после нагрузок.</li></ul><h2>Что можно сделать онлайн</h2><p>На удалённом приёме врач изучит жалобы и результаты обследований, оценит движения и при отсутствии противопоказаний покажет мягкие техники постизометрической релаксации. Это упражнения, которые пациент выполняет самостоятельно под руководством врача.</p>' }} />
              </article>
              <ServiceCta title="Обсудить безопасный план работы с болью" serviceId="manual" />
              <ServiceFaq serviceName="Мануальной терапии" />
            </div>
            <aside className="h-fit border-y border-gold/60 py-5 text-sm leading-7 text-ink/65"><strong className="mb-2 block text-pine">Важно</strong>Резкая боль, слабость в конечностях или нарушение чувствительности требуют своевременной очной оценки врача.</aside>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
