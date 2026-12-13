import { NextRequest } from "next/server"
import { Redis } from "@upstash/redis"
import { esc } from "@/lib/utils"
import { sendTelegramMessage, sendEmail } from "@/lib/notify"
import { checkTestMode } from "@/lib/booking-security"
import { previewGuard } from "@/lib/preview-guard"
import {
  buildJitsiLink,
  getOrCreateJitsiRoom,
  parsePaymentState,
  acquireProcessingLock,
  releaseProcessingLock,
  savePaymentState,
} from "@/lib/payment-webhook"
import type { PaymentState } from "@/lib/payment-webhook"

export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
})

function svc(err: string): Response {
  return Response.json({ error: err }, { status: 503, headers: { "Retry-After": "30" } });
}

export async function POST(request: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    checkTestMode();

    if (process.env.TEST_MODE !== "true") {
      const auth = request.headers.get("authorization") || ""
      if (!auth.startsWith("Basic ")) {
        return Response.json({ error: "Unauthorized" }, { status: 401 })
      }
      const decoded = Buffer.from(auth.slice(6), "base64").toString("utf8")
      const [shopId, secretKey] = decoded.split(":")
      const expectedShopId = process.env.YOOKASSA_SHOP_ID
      const expectedSecretKey = process.env.YOOKASSA_SECRET_KEY
      if (!expectedShopId || !expectedSecretKey ||
          shopId !== expectedShopId || secretKey !== expectedSecretKey) {
        return Response.json({ error: "Unauthorized" }, { status: 401 })
      }
    }

    const body = await request.json()
    const { event, object } = body

    if (event !== "payment.succeeded" || object?.status !== "succeeded") {
      return Response.json({ received: true });
    }

    const bookingId = esc(object.metadata?.booking_id || "unknown")
    const paymentId = esc(object.id)
    const amount = object.amount?.value
    const patientEmail = esc(object.metadata?.patient_email || "не указан")
    const description = esc(object.description || "Консультация")

    console.log("Payment succeeded:", { bookingId, paymentId, amount })

    let existingRaw: unknown;
    try {
      existingRaw = await redis.get(`paid:${bookingId}`);
    } catch {
      console.error("Redis get failed for", bookingId);
      return svc("Redis error");
    }

    if (existingRaw === "1" || existingRaw === "true") {
      console.log("Legacy paid flag for", bookingId, "- acknowledging");
      return Response.json({ received: true });
    }

    const existing = parsePaymentState(existingRaw);
    if (existing?.status === "completed") {
      console.log("Duplicate webhook for", paymentId, "- already completed");
      return Response.json({ received: true });
    }

    let locked = false;
    try {
      locked = await acquireProcessingLock(redis, bookingId);
    } catch {
      return svc("Redis error on lock");
    }
    if (!locked) {
      return svc("Already processing");
    }

    try {
      const state: PaymentState = existing || {
        status: "partial",
        telegram: false,
        emailPatient: false,
        emailDoctor: false,
      };

      if (!state.jitsiRoom) {
        try {
          state.jitsiRoom = await getOrCreateJitsiRoom(redis, bookingId);
          await savePaymentState(redis, bookingId, state);
        } catch {
          return svc("Redis error on Jitsi room");
        }
      }
      const jitsiLink = buildJitsiLink(state.jitsiRoom);
      const telegramConfigured = !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

      if (telegramConfigured && !state.telegram) {
        try {
          const msg = `<b>✅ ОПЛАТА ПОЛУЧЕНА</b>

💰 <b>Сумма:</b> ${amount} ₽
👤 <b>Услуга:</b> ${description}
📧 <b>Почта пациента:</b> ${patientEmail}
🆔 <b>ID брони:</b> <code>${bookingId}</code>

<b>🔽 ВАШИ ДЕЙСТВИЯ:</b>
1️⃣ Сохраните эту ссылку
2️⃣ За 10 минут до приёма отправьте ссылку пациенту
3️⃣ Нажмите на ссылку сами, чтобы войти в комнату как врач

🔗 <a href="${jitsiLink}"><b>ОТКРЫТЬ КОНСУЛЬТАЦИЮ</b></a>

<i>⚠️ Не передавайте ссылку третьим лицам.</i>`
          state.telegram = await sendTelegramMessage(msg, { disablePreview: true });
        } catch {
          state.telegram = false;
        }
        try {
          await savePaymentState(redis, bookingId, state);
        } catch {
          return svc("Redis error on state save after Telegram");
        }
      }

      if (!state.emailPatient && patientEmail && patientEmail !== "не указан") {
        try {
          state.emailPatient = await sendEmail({
            fromName: "Гурьянова В.А.",
            to: patientEmail,
            subject: "Подтверждение оплаты и ссылка на консультацию",
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="color: #0f766e;">Оплата подтверждена</h2>
                <p>Услуга: ${description}</p>
                <p>Сумма: <b>${amount} ₽</b></p>
                <div style="margin: 24px 0;">
                  <a href="${jitsiLink}" style="background: #0d9488; color: #fff; padding: 14px 28px; border-radius: 8px; text-decoration: none; display: inline-block; font-weight: bold;">
                    Присоединиться к консультации
                  </a>
                </div>
                <p style="color: #666; font-size: 14px;">
                  Откройте ссылку в Chrome или Firefox за 5 минут до начала.<br>
                  Разрешите доступ к камере и микрофону.
                </p>
                <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;">
                <p style="color: #999; font-size: 12px;">
                  ID платежа: ${paymentId}<br>
                  По вопросам: <a href="https://t.me/Docguryanovabot">@Docguryanovabot</a>
                </p>
              </div>`,
          });
        } catch {
          state.emailPatient = false;
        }
        try {
          await savePaymentState(redis, bookingId, state);
        } catch {
          return svc("Redis error on state save after patient email");
        }
      }

      if (!state.emailDoctor) {
        try {
          state.emailDoctor = await sendEmail({
            subject: `✅ Оплата ${amount} ₽ — ${description}`,
            html: `
              <p><b>Оплата получена</b></p>
              <p>Услуга: ${description}</p>
              <p>Сумма: ${amount} ₽</p>
              <p>Пациент: ${patientEmail}</p>
              <p>ID: ${bookingId}</p>
              <p><a href="${jitsiLink}">Jitsi-ссылка</a></p>
              <hr>
              <p><b>Инструкция:</b> отправьте ссылку пациенту за 10 минут до приёма.</p>`,
          });
        } catch {
          state.emailDoctor = false;
        }
        try {
          await savePaymentState(redis, bookingId, state);
        } catch {
          return svc("Redis error on state save after doctor email");
        }
      }

      const allDelivered =
        (!telegramConfigured || state.telegram) &&
        (!(patientEmail && patientEmail !== "не указан") || state.emailPatient) &&
        state.emailDoctor;

      if (allDelivered) {
        state.status = "completed";
        try {
          await savePaymentState(redis, bookingId, state);
        } catch {
          return svc("Redis error on final state save");
        }
        console.log(`Payment ${paymentId} fully processed for booking ${bookingId}`);
        return Response.json({ received: true });
      } else {
        console.log(`Payment ${paymentId} partially processed for booking ${bookingId}, will retry`);
        return svc("Some channels not delivered");
      }
    } finally {
      try { await releaseProcessingLock(redis, bookingId); } catch {}
    }
  } catch (error) {
    console.error("Webhook error:", error);
    return svc("Internal error");
  }
}
