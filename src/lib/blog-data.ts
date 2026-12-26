// src/lib/blog-data.ts
// Данные статей блога: статичные + из Vercel KV (опубликованные через админку)

import { Redis } from "@upstash/redis";

export interface BlogPost {
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  keywords: string[];
  type: "seo" | "research" | "faq";
  publishedAt: string;
  updatedAt: string;
  readTime: number;
  image?: string;
}

// Статичные статьи (fallback)
export const blogPosts: BlogPost[] = [];

// Vercel variables are raw values (unlike quoted .env file syntax). Trim accidental
// surrounding quotes so a pasted value cannot produce an invalid Redis hostname.
function cleanEnvValue(value: string | undefined): string {
  return (value ?? "").trim().replace(/^["']|["']$/g, "");
}

const redis = new Redis({
  url: cleanEnvValue(process.env.KV_REST_API_URL),
  token: cleanEnvValue(process.env.KV_REST_API_TOKEN),
});

// Все статьи: из KV + статичные (без дубликатов по slug)
export async function getAllPosts(): Promise<BlogPost[]> {
  const staticPosts = blogPosts;

  if (!process.env.KV_REST_API_URL) {
    return staticPosts;
  }

  try {
    const indexRaw = await redis.get("posts:index");
    let index: string[] = [];
    try {
      index = indexRaw ? (typeof indexRaw === "string" ? JSON.parse(indexRaw) : indexRaw) : [];
    } catch { index = []; }
    if (!Array.isArray(index)) index = [];

    const kvPosts: BlogPost[] = [];
    for (const slug of index) {
      try {
        const postRaw = await redis.get(`post:${slug}`);
        if (postRaw) {
          const post = typeof postRaw === "string" ? JSON.parse(postRaw) : postRaw;
          if (post && post.slug && post.title) {
            kvPosts.push(post);
          }
        }
      } catch {}
    }

    const allSlugs = new Set(kvPosts.map(p => p.slug));
    const combined = [...kvPosts, ...staticPosts.filter(p => !allSlugs.has(p.slug))];
    
    // Сортируем по дате публикации (новые сверху)
    combined.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
    
    return combined;
  } catch (error) {
    console.error("getAllPosts error:", error);
    return staticPosts;
  }
}

export async function getPostBySlug(slug: string): Promise<BlogPost | undefined> {
  // Сначала KV
  if (process.env.KV_REST_API_URL) {
    try {
      const postRaw = await redis.get(`post:${slug}`);
      if (postRaw) {
        const post = typeof postRaw === "string" ? JSON.parse(postRaw) : postRaw;
        if (post && post.slug) return post;
      }
    } catch {}
  }

  // Fallback на статичные
  return blogPosts.find((post) => post.slug === slug);
}

// Синхронные версии для обратной совместимости (если нужны)
export function getStaticPosts(): BlogPost[] {
  return blogPosts;
}

export function getStaticPostBySlug(slug: string): BlogPost | undefined {
  return blogPosts.find((post) => post.slug === slug);
}
