const steps = [
  { num: "01", title: "Выберите время", text: "Укажите направление, удобную дату и свободное время." },
  { num: "02", title: "Отправьте заявку", text: "Заполните короткую форму. Если потребуется онлайн-оплата, откроется защищённая страница ЮKassa." },
  { num: "03", title: "Получите подтверждение", text: "Врач проверит заявку и свяжется с вами. После подтверждения записи и оплаты вы получите ссылку на встречу." },
  { num: "04", title: "Встретьтесь с врачом", text: "Откройте ссылку в браузере и подготовьте результаты обследований." },
];

export default function HowItWorks() {
  return (
    <section className="bg-pine py-20 text-white sm:py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="max-w-2xl">
          <h2 className="font-serif text-4xl">От записи до встречи — четыре шага</h2>
          <p className="mt-4 leading-7 text-white/65">Весь процесс занимает несколько минут. Ссылка на видеоприём остаётся в письме.</p>
        </div>
        <ol className="mt-12 grid gap-px overflow-hidden border border-white/15 bg-white/15 md:grid-cols-4">
          {steps.map((step) => (
            <li key={step.num} className="bg-pine p-6 lg:p-7">
              <span className="font-serif text-3xl text-gold-light">{step.num}</span>
              <h3 className="mt-8 text-lg font-semibold">{step.title}</h3>
              <p className="mt-3 text-sm leading-6 text-white/65">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
