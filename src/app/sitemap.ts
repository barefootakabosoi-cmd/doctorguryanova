// src/app/sitemap.ts
import { MetadataRoute } from "next";
import { getAllPosts } from "@/lib/blog-data";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = SITE_URL.replace(/\/$/, "");

  const staticPages = [
    { url: `${baseUrl}/`, priority: 1.0 },
    { url: `${baseUrl}/blog`, priority: 0.9 },
    { url: `${baseUrl}/privacy`, priority: 0.3 },
    { url: `${baseUrl}/requisites`, priority: 0.3 },
  ];

  const directionPages = [
    { url: `${baseUrl}/nevrologiya`, priority: 0.8 },
    { url: `${baseUrl}/refleksoterapiya`, priority: 0.8 },
    { url: `${baseUrl}/integrativnaya-meditsina`, priority: 0.8 },
    { url: `${baseUrl}/nutritsiologiya`, priority: 0.8 },
    { url: `${baseUrl}/kompleksnaya-konsultatsiya`, priority: 0.8 },
  ];

  const posts = await getAllPosts();
  const blogPages = posts.map((post) => ({
    url: `${baseUrl}/blog/${post.slug}`,
    lastModified: new Date(post.updatedAt),
    priority: 0.7,
  }));

  return [...staticPages, ...directionPages, ...blogPages];
}
