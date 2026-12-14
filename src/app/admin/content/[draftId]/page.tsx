"use client"

import { useState, useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";

export default function EditDraftPage() {
  const params = useParams();
  const router = useRouter();
  const draftId = params.draftId as string;
  const [loading, setLoading] = useState(true);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [content, setContent] = useState("");
  const [keywords, setKeywords] = useState("");
  const [image, setImage] = useState("");
  const [publishedAt, setPublishedAt] = useState("");
  const [postType, setPostType] = useState<"seo" | "research" | "faq">("research");
  const [telegramPost, setTelegramPost] = useState("");

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    fetch("/api/content/draft?draftId=" + draftId)
      .then(async r => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "Ошибка загрузки черновика");
        return data;
      })
      .then(data => {
        setTitle(data.post?.title || "");
        setSlug(data.post?.slug || "");
        setExcerpt(data.post?.excerpt || "");
        setContent(data.post?.content || "");
        setKeywords(Array.isArray(data.post?.keywords) ? data.post.keywords.join(", ") : "");
        setImage(data.post?.image || "");
        setPublishedAt(data.post?.publishedAt || "");
        setPostType(data.post?.type || "research");
        setTelegramPost(data.telegramPost || "");
        setDraftLoaded(true);
        setLoading(false);
      })
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : "Ошибка загрузки черновика");
        setLoading(false);
      });
  }, [draftId]);

  const buildPostPayload = () => ({
    post: { title, slug: slug || undefined, excerpt, content, keywords: keywords.split(",").map(k => k.trim()).filter(Boolean), image: image || undefined, type: postType, publishedAt: publishedAt || undefined },
    telegramPost,
  });

  const handleSave = async () => {
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/content/draft?draftId=" + draftId, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPostPayload()),
      });
      if (!res.ok) throw new Error("Save failed");
      setSuccess("Черновик сохранён");
      setTimeout(() => setSuccess(""), 3000);
    } catch {
      setError("Ошибка сохранения");
    }
    setSaving(false);
  };

  const handlePublish = async () => {
    setPublishing(true);
    setError("");
    setSuccess("");
    try {
      const payload = buildPostPayload();
      const res = await fetch("/api/content/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftId, post: payload.post, telegramPost: payload.telegramPost || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Publish failed");
      if (data.telegramPublished === true) {
        setSuccess("Опубликовано на сайт и в Telegram-канал");
      } else if (data.telegramPublished === false) {
        setSuccess("Опубликовано на сайт (ошибка отправки в Telegram)");
      } else {
        setSuccess("Опубликовано на сайт (Telegram: пропущено)");
      }
      setTimeout(() => router.push("/blog/" + data.slug), 2000);
    } catch (e: any) {
      setError(e.message || "Ошибка публикации");
    }
    setPublishing(false);
  };

  if (loading) return <div className="mx-auto max-w-4xl px-4 py-8 text-ink/50">Загрузка...</div>;

  return (
    <main className="max-w-4xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold mb-6">Редактирование статьи</h1>
      {error && <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded mb-4">{error}</div>}
      {success && <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 p-4 rounded mb-4">{success}</div>}
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Заголовок статьи</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full border rounded p-2 text-sm" placeholder="Заголовок статьи" />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Краткое описание</label>
          <textarea value={excerpt} onChange={(e) => setExcerpt(e.target.value)} rows={2} className="w-full border rounded p-2 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Текст статьи</label>
          <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={20} className="w-full border rounded p-2 text-sm font-mono" />
          <p className="text-xs text-ink/40 mt-1">Можно писать обычным текстом и разделять абзацы пустой строкой. HTML-форматирование также сохраняется.</p>
        </div>
        <details className="border border-pine/10 rounded p-4">
          <summary className="cursor-pointer text-sm font-medium text-pine">Дополнительные настройки</summary>
          <div className="mt-4 space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">Адрес статьи (slug)</label>
              <input value={slug} onChange={(e) => setSlug(e.target.value)} className="w-full border rounded p-2 text-sm font-mono" placeholder="sozdastya-iz-zagolovka" />
              <p className="text-xs text-ink/40 mt-1">Оставьте пустым для автоматического создания из заголовка. При редактировании сохраните прежний адрес.</p>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Ключевые слова через запятую</label>
              <input value={keywords} onChange={(e) => setKeywords(e.target.value)} className="w-full border rounded p-2 text-sm" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Ссылка на изображение (необязательно)</label>
              <input value={image} onChange={(e) => setImage(e.target.value)} className="w-full border rounded p-2 text-sm" placeholder="https://..." />
            </div>
          </div>
        </details>
        <div>
          <label className="block text-sm font-medium mb-1">Пост для Telegram-канала (необязательно)</label>
          <textarea value={telegramPost} onChange={(e) => setTelegramPost(e.target.value)} rows={6} className="w-full border rounded p-2 text-sm" />
          <p className="text-xs text-ink/40 mt-1">Если поле заполнено, при публикации статья также отправится в Telegram-канал.</p>
        </div>
        <div className="flex gap-4 pt-4">
          <button onClick={handleSave} disabled={!draftLoaded || saving || publishing} className="bg-slate-200 text-slate-700 px-6 py-2 rounded font-medium disabled:opacity-50">{saving ? "Сохраняем..." : "Сохранить черновик"}</button>
          <button onClick={handlePublish} disabled={!draftLoaded || publishing || saving} className="bg-emerald-600 text-white px-6 py-2 rounded font-medium disabled:opacity-50">{publishing ? "Публикуем..." : "Опубликовать"}</button>
          <Link href="/admin/content" className="px-6 py-2 text-gray-500 hover:text-gray-700">К списку статей</Link>
        </div>
      </div>
    </main>
  );
}
