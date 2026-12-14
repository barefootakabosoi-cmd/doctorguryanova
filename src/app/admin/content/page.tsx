"use client"

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

interface DraftItem {
  draftId: string;
  title: string;
  updatedAt: string;
}

interface PublishedPost {
  slug: string;
  title: string;
  excerpt: string;
  type: string;
  publishedAt: string;
  readTime: number;
}

export default function AdminContentPage() {
  const router = useRouter();
  const [published, setPublished] = useState<PublishedPost[]>([]);
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [pubRes, draftsRes] = await Promise.all([
        fetch("/api/content/publish?list=published"),
        fetch("/api/content/draft?list=drafts"),
      ]);
      const pubData = await pubRes.json();
      const draftsData = await draftsRes.json();
      if (!pubRes.ok) throw new Error(pubData.error || "Ошибка загрузки публикаций");
      if (!draftsRes.ok) throw new Error(draftsData.error || "Ошибка загрузки черновиков");
      setPublished(Array.isArray(pubData.posts) ? pubData.posts : []);
      setDrafts(Array.isArray(draftsData.drafts) ? draftsData.drafts : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ошибка загрузки материалов");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCreate = async () => {
    setCreating(true);
    setError("");
    try {
      const res = await fetch("/api/content/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error("Create failed");
      const data = await res.json();
      router.push("/admin/content/" + data.draftId);
    } catch {
      setError("Ошибка создания черновика");
      setCreating(false);
    }
  };

  const handleReedit = async (slug: string) => {
    setError("");
    try {
      const res = await fetch("/api/content/draft?republish=" + slug, { method: "POST" });
      if (!res.ok) throw new Error("Failed");
      const data = await res.json();
      router.push("/admin/content/" + data.draftId);
    } catch {
      setError("Ошибка создания черновика для редактирования");
    }
  };

  if (loading) return <div className="mx-auto max-w-5xl px-6 py-12 text-ink/50">Загрузка...</div>;

  return (
    <div className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="font-serif text-4xl text-pine mb-1">Материалы</h1>
          <p className="text-ink/65 text-sm">Управление статьями блога</p>
          <Link href="/admin" className="mt-3 inline-block text-sm text-pine underline">Все разделы</Link>
        </div>
        <button onClick={handleCreate} disabled={creating}
          className="bg-pine text-cream px-5 py-2.5 rounded-lg font-medium hover:bg-spruce transition disabled:opacity-50">
          {creating ? "Создание..." : "+ Новая статья"}
        </button>
      </div>

      {error && <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded mb-6">{error}</div>}

      {/* Черновики */}
      {drafts.length > 0 && (
        <section className="mb-10">
          <h2 className="text-lg font-semibold text-pine mb-3">Черновики</h2>
          {drafts.map((d) => (
            <Link key={d.draftId} href={"/admin/content/" + d.draftId}
              className="block rounded-lg border border-pine/10 bg-white p-4 transition hover:border-gold/40">
              <div className="font-medium text-pine">{d.title || "Без заголовка"}</div>
              <div className="text-xs text-ink/40 mt-1">{d.draftId} · {new Date(d.updatedAt).toLocaleDateString("ru-RU")}</div>
            </Link>
          ))}
        </section>
      )}

      {/* Опубликованные */}
      <section>
        <h2 className="text-lg font-semibold text-pine mb-3">Опубликованные</h2>
        {published.length === 0 ? (
          <div className="text-ink/40 text-sm py-4">Ещё нет опубликованных статей</div>
        ) : (
          published.map((p) => (
            <div key={p.slug} className="rounded-lg border border-pine/10 bg-white p-4 mb-3">
              <div className="flex items-start justify-between">
                <div>
                  <Link href={"/blog/" + p.slug} className="font-medium text-pine hover:text-spruce">{p.title}</Link>
                  <div className="text-xs text-ink/40 mt-1">{new Date(p.publishedAt).toLocaleDateString("ru-RU")} · {p.readTime} мин</div>
                </div>
                <button onClick={() => handleReedit(p.slug)}
                  className="text-xs text-gold-dark hover:text-gold border border-gold/30 px-3 py-1 rounded">
                  Редактировать
                </button>
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
