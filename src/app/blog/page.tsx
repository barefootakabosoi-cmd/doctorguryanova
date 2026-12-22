import Navbar from "@/components/Navbar"
import Footer from "@/components/Footer"
import Reveal from "@/components/Reveal"
import { Metadata } from "next";
import Link from "next/link";
import { getAllPosts } from "@/lib/blog-data";

export const metadata: Metadata = {
  title: "Блог невролога — статьи о здоровье",
  description: "Полезные статьи по неврологии, рефлексотерапии, интегративной и превентивной медицине от врача с 49-летним стажем.",
  alternates: { canonical: "/blog" },
  openGraph: {
    title: "Блог невролога — статьи о здоровье",
    description: "Авторские статьи и научные обзоры Валентины Андреевны Гурьяновой.",
    url: "/blog", type: "website", siteName: "Доктор Гурьянова", locale: "ru_RU",
    images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
  },
};

export const dynamic = "force-dynamic";

export default async function BlogPage() {
  const posts = await getAllPosts();

  return (
    <>
      <Navbar />
      <main className="mx-auto max-w-5xl px-6 py-16 sm:py-20">
        <Reveal>
          <div className="max-w-3xl border-b border-pine/20 pb-10">
            <h1 className="font-serif text-4xl leading-tight text-pine sm:text-5xl">Блог невролога</h1>
            <p className="mt-5 text-lg leading-8 text-ink/65">
              Полезные статьи по неврологии, рефлексотерапии, интегративной и превентивной медицине
              от <strong>Гурьяновой Валентины Андреевны</strong> — врача-невролога с{" "}
              <strong>49-летним стажем</strong>.
            </p>
          </div>
        </Reveal>

        <div className="mt-4">
          {posts.map((post, i) => (
            <Reveal key={post.slug}>
              <article className="border-b border-pine/15 py-8 transition-colors hover:bg-porcelain/50 md:px-4">
                <div className="flex items-center gap-2 text-sm text-ink/50 mb-2">
                  <span className="rounded bg-gold/10 px-2 py-0.5 font-medium text-gold-dark">
                    {post.type === "seo" && "Статья"}
                    {post.type === "research" && "Научный обзор"}
                    {post.type === "faq" && "FAQ"}
                  </span>
                  <span>•</span>
                  <span>{post.readTime} мин чтения</span>
                  <span>•</span>
                  <span>{post.publishedAt.split("-").reverse().join(".")}</span>
                </div>

                <Link href={`/blog/${post.slug}`} className="block group">
                  <h2 className="max-w-3xl font-serif text-2xl leading-tight text-pine transition-colors group-hover:text-spruce sm:text-3xl">
                    {post.title}
                  </h2>
                  <p className="mt-3 max-w-3xl leading-7 text-ink/65">{post.excerpt}</p>
                </Link>

                <div className="mt-4 flex flex-wrap gap-2">
                  {post.keywords.slice(0, 3).map((kw) => (
                    <span key={kw} className="rounded bg-ink/5 px-2 py-1 text-xs text-ink/50">{kw}</span>
                  ))}
                </div>
              </article>
            </Reveal>
          ))}
        </div>

        {posts.length === 0 && (
          <Reveal>
            <div className="py-16">
              <h2 className="font-serif text-2xl text-pine">Материалы готовятся к публикации</h2>
              <p className="mt-3 max-w-xl leading-7 text-ink/65">
                Здесь появятся статьи, проверенные Валентиной Андреевной. Если вопрос не терпит отлагательства, запишитесь на личную консультацию.
              </p>
              <Link href="/#booking" className="mt-6 inline-block bg-pine px-6 py-3 font-semibold text-white">Выбрать время приёма</Link>
            </div>
          </Reveal>
        )}
      </main>
      <Footer />
    </>
  );
}
