import Navbar from "@/components/Navbar"
import Footer from "@/components/Footer"
import { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { getPostBySlug, getAllPosts } from "@/lib/blog-data";
import { SITE_URL } from "@/lib/site"
import { safeJsonLd } from "@/lib/content-publishing";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateStaticParams() {
  const posts = await getAllPosts();
  return posts.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const post = await getPostBySlug(slug);
  if (!post) return { title: "Статья не найдена" };

  const siteUrl = SITE_URL;
  return {
    title: post.title,
    description: post.excerpt,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      title: post.title,
      description: post.excerpt,
      type: "article",
      url: `/blog/${post.slug}`,
      siteName: "Доктор Гурьянова",
      locale: "ru_RU",
      images: post.image ? [{ url: post.image }] : [{ url: "/opengraph-image", width: 1200, height: 630 }],
      publishedTime: post.publishedAt,
      modifiedTime: post.updatedAt,
    },
  };
}

export default async function PostPage({ params }: PageProps) {
  const { slug } = await params;
  const post = await getPostBySlug(slug);

  if (!post) {
    notFound();
  }

  const siteUrl = SITE_URL;
  return (
    <>
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: safeJsonLd({
          "@context": "https://schema.org",
          "@type": "Article",
          headline: post.title,
          description: post.excerpt,
          datePublished: post.publishedAt,
          dateModified: post.updatedAt,
          author: { "@type": "Person", name: "Гурьянова Валентина Андреевна", jobTitle: "Врач-невролог" },
          publisher: { "@type": "Person", name: "Гурьянова Валентина Андреевна", url: siteUrl },
          mainEntityOfPage: `${siteUrl}/blog/${post.slug}`,
        }),
      }}
    />
    <Navbar />
    <main className="mx-auto max-w-3xl px-6 py-14 sm:py-20">
      <Link href="/blog" className="text-sm text-charcoal/50 hover:text-gold transition-colors mb-6 inline-block">
        ← Все статьи
      </Link>

      <article>
        <div className="flex items-center gap-2 text-sm text-charcoal/50 mb-4">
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

        <h1 className="font-serif text-4xl leading-tight text-pine sm:text-5xl">{post.title}</h1>
        <p className="mt-5 text-lg leading-8 text-ink/65">{post.excerpt}</p>

        {post.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={post.image} alt="" className="mt-8 h-auto w-full rounded-lg object-cover" />
        )}

        <div className="my-9 flex items-center gap-4 border-y border-pine/15 py-5">
          <Image src="/images/doctor-author.jpg" alt="Гурьянова Валентина Андреевна" width={64} height={64} className="h-16 w-16 rounded-full object-cover" />
          <div><p className="font-semibold text-pine">Гурьянова Валентина Андреевна</p><p className="mt-1 text-sm text-ink/65">Врач-невролог высшей категории · 49 лет практики</p></div>
        </div>

        <div
          className="prose prose-lg prose-slate max-w-none article-content prose-headings:font-serif prose-headings:text-pine prose-p:leading-8"
          dangerouslySetInnerHTML={{ __html: post.content }}
        />

        <div className="flex flex-wrap gap-2 mt-8 pt-8 border-t border-charcoal/10">
          {post.keywords.map((kw) => (
            <span key={kw} className="text-xs text-charcoal/50 bg-charcoal/5 px-2 py-1 rounded">
              {kw}
            </span>
          ))}
        </div>

        <div className="mt-10 bg-sage p-7">
          <p className="text-charcoal mb-4">
            Нужна консультация невролога с 49-летним опытом?
          </p>
          <Link
            href="/#booking"
            className="inline-block bg-pine px-6 py-3 font-semibold text-white transition-colors hover:bg-spruce"
          >
            Записаться на приём
          </Link>
        </div>

        <div className="mt-6 p-4 bg-charcoal/5 border-l-4 border-gold rounded">
          <p className="text-sm text-charcoal/70">
            <strong>Важно:</strong> Информация носит образовательный характер и не заменяет консультацию врача.
          </p>
        </div>
      </article>
    </main>
    <Footer />
    </>
  );
}
