import Link from "next/link";

export default function FinalCTA() {
  return (
    <section className="bg-sage py-20">
      <div className="max-w-3xl mx-auto px-6 text-center">
        <h2 className="text-3xl md:text-4xl font-serif text-pine mb-6">
          Готовы разобраться в вашем здоровье?
        </h2>
        <p className="text-ink/65 mb-10 leading-relaxed text-lg">
          Если вы хотите разобрать симптомы, результаты обследований или получить второе мнение — запишитесь на онлайн-консультацию.
        </p>
        <Link
          href="/#booking" 
          className="inline-block bg-pine px-10 py-4 text-base font-semibold text-white transition-colors hover:bg-spruce"
        >
          Записаться на консультацию
        </Link>
      </div>
    </section>
  );
}
