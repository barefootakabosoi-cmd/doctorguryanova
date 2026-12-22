import Link from "next/link";
import Reveal from "@/components/Reveal";

export default function FinalCTA() {
  return (
    <Reveal>
      <section className="bg-sage py-20">
        <div className="mx-auto max-w-3xl px-6 text-center">
          <h2 className="font-serif text-3xl leading-tight text-pine md:text-4xl">
            Готовы разобраться в вашем здоровье?
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-lg leading-8 text-ink/65">
            Если вы хотите разобрать симптомы, результаты обследований или получить второе мнение — запишитесь на онлайн-консультацию.
          </p>
          <Link
            href="/#booking"
            className="mt-8 inline-block bg-pine px-10 py-4 text-base font-semibold text-white transition-all hover:bg-spruce hover:shadow-lg"
          >
            Записаться на консультацию
          </Link>
        </div>
      </section>
    </Reveal>
  );
}
