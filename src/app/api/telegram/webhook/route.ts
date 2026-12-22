import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { sendTelegramMessage } from "@/lib/notify";
import { verifyWebhookSecret, isCallbackActionAllowed } from "@/lib/telegram-security";
import { checkRateLimit } from "@/lib/rate-limit";
import { previewGuard } from "@/lib/preview-guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

async function answerCallbackQuery(callbackId: string, text: string) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return;
  await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackId, text }),
  });
}

/** Организационный ответ пациенту — без медицинских консультаций. */
async function handlePatientMessage(chatId: number, _text: string) {
  await sendTelegramMessage(
    "Я — организационный помощник Гурьяновой Валентины Андреевны, врача-невролога с 49-летним стажем.\n\n"
    + "Я помогаю с записью на приём и навигацией по сайту. "
    + "Если вам нужна консультация врача, пожалуйста, запишитесь через форму на сайте:\n"
    + "https://doctorguryanova.ru/#booking\n\n"
    + "По медицинским вопросам врач отвечает только в рамках личной консультации.",
    { chatId: String(chatId) }
  );
}

export async function POST(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    if (!process.env.TELEGRAM_WEBHOOK_SECRET) {
      return NextResponse.json({ error: "Telegram webhook not configured" }, { status: 503 });
    }

    const secretValid = await verifyWebhookSecret(req);
    if (!secretValid) {
      return NextResponse.json({ error: "Invalid webhook secret" }, { status: 401 });
    }

    const update = await req.json();
    console.log("[webhook] update type:", update.message ? "message" : update.callback_query ? "callback" : "other");

    // Handle direct messages (patient triage — организационная помощь)
    if (update.message && !update.callback_query && update.message.chat.type === "private") {
      const chatId = update.message.chat.id;
      const text: string = (update.message.text || "").trim();
      const isBot = update.message.from?.is_bot;

      if (!text || isBot) {
        return NextResponse.json({ ok: true });
      }

      if (text.startsWith("/start")) {
        await sendTelegramMessage(
          "Здравствуйте! Я — организационный помощник.\n\n"
          + "Я помогаю с записью на приём и ориентацией по сайту. "
          + "Если вы не можете разобраться с навигацией сайта или записью, я подскажу.\n\n"
          + "Записаться на консультацию: https://doctorguryanova.ru/#booking\n"
          + "Посмотреть направления работы: https://doctorguryanova.ru/",
          { chatId: String(chatId) }
        );
        return NextResponse.json({ ok: true });
      }

      const rl = await checkRateLimit(redis, `triagemin:${chatId}`, 10, 60_000);
      if (!rl.allowed) {
        await sendTelegramMessage(
          `Пожалуйста, подождите ${rl.retryAfter} секунд перед следующим сообщением.`,
          { chatId: String(chatId) }
        );
        return NextResponse.json({ ok: true });
      }

      await handlePatientMessage(chatId, text);
      return NextResponse.json({ ok: true });
    }

    // Handle callback queries (buttons)
    const callback = update.callback_query;
    if (!callback) {
      return NextResponse.json({ ok: true });
    }

    const callbackId = callback.id;
    const data: string = callback.data || "";
    const chatId = callback.message?.chat?.id?.toString();
    const fromId = callback.from?.id;

    console.log("[webhook] Callback:", data, "from chat", chatId);

    if (!isCallbackActionAllowed(fromId, chatId)) {
      return NextResponse.json({ ok: true });
    }

    // ⚠️ ДИСАБЛЕНО: генерация и публикация статей через Telegram отключены.
    await answerCallbackQuery(callbackId, "Эта функция отключена");
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("[webhook] error:", error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
}
