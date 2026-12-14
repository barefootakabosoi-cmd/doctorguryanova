import Navbar from "@/components/Navbar"
import Footer from "@/components/Footer"
import { Metadata } from "next";
import Link from "next/link";
import { getAllPosts } from "@/lib/blog-data";

export const metadata: Metadata = {
  title: "Блог невролога — статьи о здоровье",
  description: "Полезные статьи о неврологии, рефлексотерапии, гирудотерапии и остеопатии от врача с 49-летним стажем.",
  alternates: { canonical: "/blog" },
  openGraph: {
    title: "Блог невролога — статьи о здоровье",
    description: "Авторские статьи и научные обзоры Валентины Андреевны Гурьяновой.",
    url: "/blog",
    type: "website",
    siteName: "Доктор Гурьянова",
    locale: "ru_RU",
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
      <div className="max-w-3xl border-b border-pine/20 pb-10">
      <h1 className="font-serif text-5xl text-pine">Блог невролога</h1>
      <p className="mt-5 text-lg leading-8 text-ink/65">
        Полезные статьи о неврологии, рефлексотерапии, гирудотерапии и остеопатии
        от <strong>Гурьяновой Валентины Андреевны</strong> — врача-невролога с{" "}
        <strong>49-летним стажем</strong>. Материалы публикуются после проверки врачом.
      </p>
      </div>

      <div className="mt-4">
        {posts.map((post) => (
          <article
            key={post.slug}
            className="border-b border-pine/15 py-8"
          >
            <div className="flex items-center gap-2 text-sm text-charcoal/50 mb-2">
              <span className="bg-gold/10 text-gold-dark px-2 py-0.5 rounded font-medium">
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
              <h2 className="max-w-3xl font-serif text-3xl leading-tight text-pine transition-colors group-hover:text-spruce">
                {post.title}
              </h2>
              <p className="mt-3 max-w-3xl leading-7 text-ink/65">{post.excerpt}</p>
            </Link>

            <div className="flex flex-wrap gap-2 mt-4">
              {post.keywords.slice(0, 3).map((kw) => (
                <span key={kw} className="text-xs text-charcoal/50 bg-charcoal/5 px-2 py-1 rounded">
                  {kw}
                </span>
              ))}
            </div>
          </article>
        ))}
      </div>

      {posts.length === 0 && (
        <div className="py-16"><h2 className="font-serif text-2xl text-pine">Материалы готовятся к публикации</h2><p className="mt-3 max-w-xl leading-7 text-ink/65">Здесь появятся статьи, проверенные Валентиной Андреевной. Если вопрос не терпит отлагательства, запишитесь на личную консультацию.</p><Link href="/#booking" className="mt-6 inline-block bg-pine px-6 py-3 font-semibold text-white">Выбрать время приёма</Link></div>
      )}
    </main>
    <Footer />
    </>
  );
}
