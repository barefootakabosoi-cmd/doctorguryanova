import Link from "next/link";
import type { Metadata } from "next";

export const revalidate = 300;

import { SITE_URL } from "@/lib/site"
import { getAllPosts } from "@/lib/blog-data";
import Navbar from "@/components/Navbar"
import Hero from "@/components/Hero"
import Methods from "@/components/Methods"
import About from "@/components/About"
import HowItWorks from "@/components/HowItWorks"
import Reviews from "@/components/Reviews"
import SEOSections from "@/components/SEOSections"
import BookingForm from "@/components/BookingForm"
import FinalCTA from "@/components/FinalCTA"
import Footer from "@/components/Footer"
import Reveal from "@/components/Reveal"

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  openGraph: { type: "website", url: "/" },
};

const physicianJsonLd = {
  "@context": "https://schema.org",
  "@type": "Physician",
  name: "Гурьянова Валентина Андреевна",
  description: "Невролог, рефлексотерапевт. 49 лет практики. Онлайн-консультации.",
  url: SITE_URL,
  telephone: "+7 (995) 920-40-53",
  medicalSpecialty: ["Неврология", "Рефлексотерапия", "Интегративная медицина", "Нутрициология"],
  address: { "@type": "PostalAddress", addressCountry: "RU", addressLocality: "Москва" },
  priceRange: "3500-5000 RUB",
}

export default async function Home() {
  const posts = await getAllPosts();
  return (
    <main className="min-h-screen bg-porcelain text-ink">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(physicianJsonLd) }}
      />
      <Navbar />
      <Hero />
      <Methods />
      <About />
      <HowItWorks />
      <Reviews />
      <SEOSections />
      <BookingForm />
      {posts.length > 0 && (
        <Reveal>
          <section className="bg-white px-6 py-20">
            <div className="mx-auto max-w-5xl">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <h2 className="font-serif text-3xl text-pine accent-gold inline-block">Статьи врача</h2>
                <Link href="/blog" className="font-semibold text-spruce transition-colors hover:text-pine">Все статьи</Link>
              </div>
              <div className="mt-10 border-t border-pine/20">
                {posts.slice(0, 4).map((post) => (
                  <Link
                    href={`/blog/${post.slug}`}
                    key={post.slug}
                    className="group grid gap-2 border-b border-pine/15 py-6 transition-colors hover:bg-porcelain/50 md:grid-cols-[1fr_auto] md:items-center md:px-4"
                  >
                    <div>
                      <h3 className="font-serif text-xl text-pine transition-colors group-hover:text-spruce">{post.title}</h3>
                      <p className="mt-2 max-w-2xl text-sm leading-6 text-ink/65">{post.excerpt}</p>
                    </div>
                    <span className="text-sm text-ink/65">{post.readTime} мин чтения</span>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        </Reveal>
      )}
      <FinalCTA />
      <Footer />
    </main>
  )
}
