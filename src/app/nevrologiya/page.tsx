import { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";

export const metadata: Metadata = {
  title: "Онлайн-консультация невролога",
  description: "Профессиональная онлайн-консультация невролога с 49-летним стажем. Лечение головных болей, остеохондроза, невралгии. Запись на видеоприём.",
  alternates: { canonical: "/nevrologiya" },
  openGraph: { title: "Онлайн-консультация невролога", description: "Профессиональная онлайн-консультация невролога с 49-летним стажем. Запись на видеоприём." },
};

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <>
      <Navbar />
      <main className="bg-white">
        <header className="border-b border-pine/10 bg-porcelain">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-16 md:grid-cols-[1.2fr_.8fr] md:items-end md:py-20">
            <div>
              <p className="mb-4 text-sm font-semibold text-spruce">Неврология</p>
              <h1 className="max-w-2xl font-serif text-4xl leading-tight text-pine sm:text-5xl">Онлайн-консультация невролога</h1>
              <p className="mt-5 max-w-xl text-lg leading-8 text-ink/65">Экспертный разбор симптомов и обследований без поездки в клинику.</p>
            </div>
            <div className="border-l-2 border-gold pl-5 text-sm leading-7 text-ink/65">49 лет клинической практики<br />Врач высшей категории<br />Видеоприём в браузере</div>
          </div>
        </header>
        <div className="mx-auto max-w-4xl px-6 py-14">
          <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8 prose-li:leading-7">
            <div dangerouslySetInnerHTML={{ __html: '<p>Неврология — это область медицины, связанная с диагностикой и лечением заболеваний центральной и периферической нервной системы. Онлайн-консультация невролога позволяет получить экспертное медицинское заключение без необходимости посещения клиники, что особенно важно для пациентов из регионов и с ограниченной мобильностью.</p><h2>С какими симптомами обращаются к неврологу онлайн</h2><ul><li><strong>Головные боли и мигрени</strong> — хронические боли, влияющие на качество жизни.</li><li><strong>Головокружения и нарушение координации</strong>.</li><li><strong>Боли в спине и шее</strong> — остеохондроз, радикулит, протрузии и грыжи дисков.</li><li><strong>Онемение конечностей</strong> — покалывание, снижение чувствительности.</li><li><strong>Шум в ушах</strong>.</li><li><strong>Нарушения сна и хроническая усталость</strong>.</li></ul><h2>Как проходит онлайн-приём</h2><p>Консультация проводится через видеосвязь. Врач собирает анамнез, анализирует симптомы, изучает результаты обследований (МРТ, КТ) и обсуждает с вами дальнейшую тактику.</p>' }} />
          </article>
          <ServiceCta title="Разобрать симптомы и результаты обследований" />
          <ServiceFaq serviceName="Онлайн-консультации невролога" />
        </div>
      </main>
      <Footer />
    </>
  );
}
