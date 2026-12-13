import { previewGuard } from '@/lib/preview-guard';
import { NextResponse } from "next/server";
import { generateArticle } from "@/lib/content-pipeline";
import { getRandomCluster } from "@/lib/seo-keywords";
import { Redis } from "@upstash/redis";
import { sendTelegramMessage } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

export async function GET(req: Request) {
  const guard = previewGuard();
  if (guard) return guard;
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: "Cron not configured" }, { status: 503 });
  }
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!process.env.KV_REST_API_URL) {
    return NextResponse.json({ error: "KV not configured" }, { status: 503 });
  }

  try {
    console.log("[cron] Запуск...");
    const cluster = getRandomCluster();
    const result = await generateArticle(cluster.primary, cluster);
    if (result.status === "no_suitable_topic") {
      return NextResponse.json({
        success: true,
        status: "no_suitable_topic",
        failureReason: result.failureReason ?? null,
        lastAttemptId: result.lastAttemptId ?? null,
      });
    }
    const generated = result.content;

    const draftId = `draft-${Date.now()}`;
    await redis.set(draftId, JSON.stringify(generated), { ex: 86400 * 7 });

    await sendTelegramMessage(
      `<b>🤖 Автогенерация</b>\n\n<b>Тема:</b> ${generated.post.title}\n<b>Время чтения:</b> ${generated.post.readTime} мин\n\n<i>Черновик: ${draftId}</i>`,
      {
        disablePreview: true,
        replyMarkup: {
          inline_keyboard: [
            [{ text: "✅ Опубликовать", callback_data: `publish|${draftId}` }],
            [{ text: "📝 Открыть редактор", url: `https://doctorguryanova.ru/admin/content/${draftId}` }],
            [{ text: "❌ Отклонить", callback_data: `reject|${draftId}` }],
          ],
        },
      }
    );

    return NextResponse.json({ success: true, draftId });
  } catch (error: any) {
    console.error("[cron] error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
