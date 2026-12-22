import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "Остеопатия",
  description: "Онлайн-консультация остеопата. Разбор болей в спине, шее и ограничений движения. Запись на видеоприём.",
  alternates: { canonical: "/osteopatiya" },
  openGraph: { title: "Остеопатия", description: "Онлайн-консультация остеопата. Разбор болей в спине, шее и ограничений движения. Запись на видеоприём.", type: "website", url: "/osteopatiya", siteName: "Доктор Гурьянова", locale: "ru_RU", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
};

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <>
      <Navbar />
      <main className="bg-white">
        <header className="bg-sage px-6 py-16 text-center sm:py-24">
          <p className="text-sm font-semibold text-spruce">Движение без скованности</p>
          <h1 className="mx-auto mt-4 max-w-3xl font-serif text-5xl leading-tight text-pine sm:text-6xl">Остеопатия</h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-8 text-ink/65">Функциональная оценка движений, осанки и мышечного напряжения во время видеоконсультации.</p>
        </header>
        <div className="mx-auto max-w-3xl px-6 py-14">
          <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8">
            <div dangerouslySetInnerHTML={{ __html: '<p>Остеопатия — подход к оценке нарушений в работе опорно-двигательного аппарата и мягких тканей. На консультации важно понять, какие факторы связаны с болью и ограничением движений.</p><h2>С чем можно обратиться</h2><ul><li>Боли в спине и шее, скованность движений.</li><li>Головные боли и головокружения — после оценки возможных причин.</li><li>Ограничение подвижности суставов.</li><li>Мышечное напряжение и дискомфорт после нагрузок.</li></ul><h2>Как проходит онлайн-консультация</h2><p>Во время видеоприёма врач собирает анамнез и предлагает простые функциональные тесты. Вы показываете движения, которые вызывают дискомфорт. По итогам врач обсуждает возможные причины симптомов и дальнейший план обследования или лечения.</p>' }} />
          </article>
          <ServiceCta title="Разобрать причины боли и ограничения движений" serviceId="osteopat" />
          <ServiceFaq serviceName="Остеопатии" />
        </div>
      </main>
      <Footer />
    </>
  );
}
