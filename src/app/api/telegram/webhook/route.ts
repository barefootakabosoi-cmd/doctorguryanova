import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { chatCompletion } from "@/lib/gigachat";
import { generateArticleByKeyword } from "@/lib/content-pipeline";
import { sendTelegramMessage } from "@/lib/notify";
import {
  validateDraftId,
  parseRedisValue,
  sanitizePost,
  publishPost,
  formatChannelPost,
} from "@/lib/content-publishing";
import { verifyWebhookSecret, isCallbackActionAllowed } from "@/lib/telegram-security";
import { checkRateLimit } from "@/lib/rate-limit";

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

async function editMessage(chatId: string, messageId: number, text: string) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return;
  await fetch(`https://api.telegram.org/bot${botToken}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
}

async function postToChannel(text: string): Promise<boolean> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!botToken || !channelId) {
    console.log("[webhook] TELEGRAM_CHANNEL_ID не задан — пропуск поста в канал");
    return false;
  }
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: channelId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  if (!res.ok) {
    console.error("[webhook] Channel post error:", await res.text());
    return false;
  }
  console.log("[webhook] Пост опубликован в канал");
  return true;
}

async function rejectDraft(draftId: string) {
  if (!process.env.KV_REST_API_URL) return;
  await redis.del(draftId);
  console.log(`[webhook] Черновик удалён: ${draftId}`);
}

async function handlePatientMessage(chatId: number, text: string) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return;

  await fetch(`https://api.telegram.org/bot${botToken}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "typing" }),
  });

  try {
    const result = await chatCompletion({
      messages: [
        {
          role: "system",
          content: `Ты — медицинский ассистент врача-невролога Гурьяновой Валентины Андреевны. 
Пациент описывает свои симптомы. Твоя задача:
1. Кратко и экспертно объяснить, с чем это может быть связано (неврология, остеохондроз, ВСД и т.д.).
2. НЕ ставить точный диагноз и НЕ назначать лечение.
3. Мягко порекомендовать онлайн-консультацию невролога.
4. Дать прямую ссылку на запись: https://doctorguryanova.ru#booking
Ответ должен быть коротким, на русском языке, без эмодзи.`
        },
        { role: "user", content: text }
      ],
      temperature: 0.3,
      max_tokens: 500,
    });
    const reply = result.choices?.[0]?.message?.content || "Извините, не удалось обработать запрос.";
    await sendTelegramMessage(reply, { chatId: String(chatId) });
  } catch (err) {
    console.error("[webhook] chatCompletion error:", err);
    await sendTelegramMessage("Извините, произошла ошибка. Попробуйте позже.", { chatId: String(chatId) });
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!process.env.TELEGRAM_WEBHOOK_SECRET) {
      return NextResponse.json({ error: "Webhook secret not configured" }, { status: 503 });
    }
    if (!verifyWebhookSecret(req)) {
      return NextResponse.json({ error: "Invalid secret" }, { status: 401 });
    }

    const update = await req.json();
    console.log("[webhook] update type:", update.message ? "message" : update.callback_query ? "callback" : "other");

    if (update.message && !update.callback_query && update.message.chat.type === "private") {
      const chatId = update.message.chat.id;
      const text: string = (update.message.text || "").trim();
      const isBot = update.message.from?.is_bot;

      if (!text || isBot) {
        return NextResponse.json({ ok: true });
      }

      if (text.startsWith("/start")) {
        await sendTelegramMessage(
          "Здравствуйте! Я — ИИ-ассистент Гурьяновой Валентины Андреевны, врача-невролога с 49-летним стажем.\n\nОпишите свои симптомы, и я помогу разобраться.",
          { chatId: String(chatId) }
        );
        return NextResponse.json({ ok: true });
      }

      const rl = await checkRateLimit(redis, `triagemin:${chatId}`, 5, 60_000);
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

    const callback = update.callback_query;
    const callbackId = callback.id;
    const data: string = callback.data || "";
    const chatId = callback.message?.chat?.id?.toString();
    const messageId = callback.message?.message_id;
    const fromId = callback.from?.id;

    console.log(`[webhook] Callback: ${data} from chat ${chatId}`);

    const [action, rawDraftId] = data.split("|");

    if ((action === "publish" || action === "reject" || action === "kwgen") && rawDraftId) {
      if (!isCallbackActionAllowed(fromId, chatId)) {
        await answerCallbackQuery(callbackId, "Действие запрещено");
        return NextResponse.json({ ok: true });
      }
    }

    if (action === "publish" && rawDraftId) {
      if (!validateDraftId(rawDraftId)) {
        await answerCallbackQuery(callbackId, "Некорректный ID черновика");
        return NextResponse.json({ ok: true });
      }
      if (!process.env.KV_REST_API_URL) {
        await answerCallbackQuery(callbackId, "KV не настроен");
        return NextResponse.json({ ok: true });
      }

      const draftRaw = await redis.get(rawDraftId);
      if (!draftRaw) {
        await answerCallbackQuery(callbackId, "Черновик не найден (истёк?)");
        if (chatId && messageId) {
          await editMessage(chatId, messageId, "❌ Черновик не найден (истёк срок 7 дней)");
        }
        return NextResponse.json({ ok: true });
      }

      const draftData = parseRedisValue(draftRaw);
      const raw = draftData.post;
      if (!raw || !raw.title || !raw.content) {
        await answerCallbackQuery(callbackId, "Черновик повреждён: нет title/content");
        return NextResponse.json({ ok: true });
      }

      const post = sanitizePost(raw);
      await publishPost(redis, post, rawDraftId);

      let posted = false;
      if (draftData.telegramPost) {
        const channelMsg = formatChannelPost(draftData.telegramPost, post.slug);
        posted = await postToChannel(channelMsg);
      }

      const answerText = posted ? "✅ Опубликовано на сайт + в канал" : "✅ Опубликовано на сайт (Telegram пропущен)";
      await answerCallbackQuery(callbackId, answerText);

      if (chatId && messageId) {
        const channelLine = posted
          ? `\n📢 В канале: @guryanova_neuro`
          : `\n📢 Telegram: не опубликовано`;
        await editMessage(
          chatId,
          messageId,
          `✅ <b>ОПУБЛИКОВАНО</b>\n\n<b>${post.title}</b>\n\n📖 На сайте: https://doctorguryanova.ru/blog/${post.slug}${channelLine}`
        );
      }

      console.log(`[webhook] Статья опубликована: ${post.title}, telegram: ${posted}`);
      return NextResponse.json({ ok: true });

    } else if (action === "reject" && rawDraftId) {
      if (!validateDraftId(rawDraftId)) {
        await answerCallbackQuery(callbackId, "Некорректный ID черновика");
        return NextResponse.json({ ok: true });
      }
      await rejectDraft(rawDraftId);
      await answerCallbackQuery(callbackId, "❌ Отклонено");
      if (chatId && messageId) {
        await editMessage(chatId, messageId, "❌ Черновик отклонён и удалён");
      }
      console.log(`[webhook] Черновик отклонён: ${rawDraftId}`);

    } else if (action === "kwgen" && rawDraftId) {
      if (!process.env.KV_REST_API_URL) {
        await answerCallbackQuery(callbackId, "KV не настроен");
        return NextResponse.json({ ok: true });
      }

      const lockKey = `kwgen:lock:${rawDraftId}`;
      const lock = await redis.set(lockKey, "1", { nx: true, ex: 300 });
      if (!lock) {
        await answerCallbackQuery(callbackId, "⏳ Черновик уже генерируется, подожди пару минут");
        return NextResponse.json({ ok: true });
      }

      try {
        const phraseRaw = await redis.get(`kw:${rawDraftId}`);
        const phrase = typeof phraseRaw === "string" ? phraseRaw.trim() : "";
        if (!phrase) {
          await answerCallbackQuery(callbackId, "Запрос не найден (истёк срок 7 дней)");
          return NextResponse.json({ ok: true });
        }

        console.log(`[webhook] kwgen: генерация по запросу "${phrase}"`);
        const genResult = await generateArticleByKeyword(phrase);
        if (genResult.status === "no_suitable_topic") {
          await answerCallbackQuery(callbackId, "Не удалось найти данные по этой теме");
          return NextResponse.json({ ok: true });
        }
        const generated = genResult.content;
        const newDraftId = `draft-${Date.now()}`;
        await redis.set(newDraftId, JSON.stringify(generated), { ex: 86400 * 7 });

        await sendTelegramMessage(
          `<b>📝 Черновик по запросу из дайджеста</b>\n\n<b>Запрос:</b> ${phrase.replace(/</g, "&lt;")}\n<b>Статья:</b> ${generated.post.title.replace(/</g, "&lt;")}\n<b>Время чтения:</b> ${generated.post.readTime} мин`,
          {
            disablePreview: true,
            replyMarkup: {
              inline_keyboard: [
                [{ text: "✅ Опубликовать", callback_data: `publish|${newDraftId}` }],
                [{ text: "📝 Открыть редактор", url: `https://doctorguryanova.ru/admin/content/${newDraftId}` }],
                [{ text: "❌ Отклонить", callback_data: `reject|${newDraftId}` }],
              ],
            },
          }
        );

        await answerCallbackQuery(callbackId, "✅ Черновик готов — смотри следующее сообщение");
        if (chatId && messageId) {
          await editMessage(chatId, messageId, `✅ По запросу «${phrase.replace(/</g, "&lt;")}» создан черновик статьи. Ревью — в сообщении ниже.`);
        }
      } catch (e: any) {
        console.error("[webhook] kwgen error:", e);
        await redis.del(lockKey);
        await answerCallbackQuery(callbackId, "Ошибка генерации, попробуй ещё раз");
      }
    } else {
      await answerCallbackQuery(callbackId, "Неизвестное действие");
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("[webhook] error:", error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
}
