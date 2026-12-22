import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";
import Reveal from "@/components/Reveal";

export const metadata: Metadata = {
  title: "Онлайн-консультация невролога",
  description: "Информационно-консультационный разбор жалоб и обследований с неврологом. Онлайн без поездки в клинику.",
  alternates: { canonical: "/nevrologiya" },
  openGraph: {
    title: "Онлайн-консультация невролога",
    description: "Информационно-консультационный разбор жалоб и обследований с неврологом.",
    type: "website", url: "/nevrologiya", siteName: "Доктор Гурьянова", locale: "ru_RU",
    images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
  },
};

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <>
      <Navbar />
      <main className="bg-white">
        <header className="border-b border-pine/10 bg-porcelain">
          <div className="mx-auto grid max-w-7xl gap-10 px-6 py-16 md:grid-cols-[1.2fr_.8fr] md:items-end md:py-20">
            <div>
              <p className="mb-4 text-sm font-semibold text-spruce">Неврология</p>
              <h1 className="max-w-2xl font-serif text-4xl leading-tight text-pine sm:text-5xl">Онлайн-консультация невролога</h1>
              <p className="mt-5 max-w-xl text-lg leading-8 text-ink/65">Разбор симптомов и обследований без поездки в клинику.</p>
            </div>
            <div className="border-l-2 border-gold pl-5 text-sm leading-7 text-ink/65">
              49 лет клинической практики<br />Врач высшей категории<br />Видеоприём в браузере
            </div>
          </div>
        </header>
        <div className="mx-auto max-w-4xl px-6 py-14">
          <Reveal>
            <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8 prose-li:leading-7">
              <div dangerouslySetInnerHTML={{ __html: '<p>Неврология — это область медицины, связанная с диагностикой и коррекцией состояний центральной и периферической нервной системы. На онлайн-консультации врач проводит информационно-консультационный разбор ваших жалоб и предоставленных результатов обследований, что помогает сориентироваться в симптомах и определить дальнейшие шаги.</p><p class="text-sm text-ink/50">Важно: онлайн-консультация не заменяет очный осмотр и не предполагает постановку окончательного диагноза или назначение лечения. Цель — предварительный разбор ситуации врачом.</p><h2>С какими симптомами можно обратиться к неврологу онлайн</h2><ul><li><strong>Головные боли и мигрени</strong> — хронические боли, влияющие на качество жизни.</li><li><strong>Головокружения и нарушение координации</strong>.</li><li><strong>Боли в спине и шее</strong> — остеохондроз, радикулит, протрузии и грыжи дисков.</li><li><strong>Онемение конечностей</strong> — покалывание, снижение чувствительности.</li><li><strong>Шум в ушах</strong>.</li><li><strong>Нарушения сна и хроническая усталость</strong>.</li></ul><h2>Как проходит онлайн-приём</h2><p>Консультация проводится через видеосвязь. Врач собирает анамнез, анализирует симптомы, изучает результаты обследований (МРТ, КТ) и обсуждает с вами дальнейшую тактику.</p>' }} />
            </article>
          </Reveal>
          <Reveal>
            <ServiceCta title="Разобрать симптомы и результаты обследований" serviceId="nevro" />
          </Reveal>
          <Reveal>
            <ServiceFaq serviceName="Онлайн-консультации невролога" />
          </Reveal>
        </div>
      </main>
      <Footer />
    </>
  );
}
