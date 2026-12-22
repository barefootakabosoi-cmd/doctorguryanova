
type QA = { q: string; a: string };

const BASE_QA: QA[] = [
  {
    q: "Как записаться на приём?",
    a: "Выберите дату и время в форме записи на главной странице, укажите имя, телефон и email. Врач проверит заявку и свяжется с вами. После подтверждения записи и оплаты вы получите ссылку на видеовстречу (для онлайн-приёма).",
  },
  {
    q: "Как проходит онлайн-консультация?",
    a: "В назначенное время вы переходите по ссылке из письма — видеовстреча проходит в браузере, без установки программ. Врач беседует с вами, уточняет жалобы и анамнез, обсуждает дальнейшие действия.",
  },
  {
    q: "Нужны ли документы или результаты обследований?",
    a: "Если у вас есть заключения, снимки или результаты анализов — подготовьте их к консультации: это поможет врачу точнее оценить ситуацию. Специальная подготовка не требуется.",
  },
  {
    q: "Можно ли перенести запись?",
    a: "Да, напишите в Telegram-чат клиники или ответьте на письмо с подтверждением — мы подберём другое время.",
  },
];

export default function ServiceFaq({ serviceName }: { serviceName: string }) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: BASE_QA.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };

  return (
    <section className="mt-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <h2 className="font-serif text-2xl leading-tight text-pine">
        Частые вопросы: {serviceName}
      </h2>
      <div className="mt-6 border-t border-pine/15">
        {BASE_QA.map((item) => (
          <details
            key={item.q}
            className="group border-b border-pine/15 transition-colors open:bg-sage/20"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-5 px-3 py-5 font-medium text-pine transition-colors hover:text-spruce">
              {item.q}
              <span className="shrink-0 text-xl leading-none text-ink/40 transition-transform duration-200 group-open:rotate-45">
                +
              </span>
            </summary>
            <p className="px-3 pb-5 leading-7 text-ink/65">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
