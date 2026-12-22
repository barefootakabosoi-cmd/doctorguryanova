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
  verifyYooKassaPayment,
  saveCancelledState,
  isPaidPaymentValue,
  releaseBookingSlot,
  getBookingDateTime,
  addPaymentEvent,
  saveRefundState,
} from "@/lib/payment-webhook"
import type { PaymentState, ExpectedOrder } from "@/lib/payment-webhook"

export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
})

function svc(err: string): Response {
  return Response.json({ error: err }, { status: 503, headers: { "Retry-After": "30" } });
}

/**
 * Check whether a specific event type has already been recorded in payment events.
 */
async function hasEvent(
  redis: { lrange(key: string, start: number, stop: number): Promise<string[]> },
  bookingId: string,
  eventType: string
): Promise<boolean> {
  const key = `booking:payment-events:${bookingId}`;
  const raw = await redis.lrange(key, 0, 9);
  return raw.some((s) => {
    try {
      const p = JSON.parse(s);
      return p?.type === eventType;
    } catch {
      return false;
    }
  });
}

async function handleCanceled(body: any, redis: Redis): Promise<Response> {
  const object = body.object;
  if (!object) {
    return Response.json({ received: true });
  }

  const bookingId = esc(object.metadata?.booking_id || "unknown");
  const paymentId = esc(object.id);

  console.log("Payment canceled:", { bookingId, paymentId });

  // Idempotency: already marked cancelled
  try {
    const existing = await redis.get("cancelled:" + bookingId);
    if (existing) {
      console.log("Cancel already recorded for", bookingId);
      return Response.json({ received: true });
    }
  } catch {
    return svc("Redis error");
  }

  // Must NOT cancel if already paid (partial/completed/legacy 1/refunded)
  let paidRaw: unknown;
  try {
    paidRaw = await redis.get("paid:" + bookingId);
  } catch {
    return svc("Redis error");
  }
  if (isPaidPaymentValue(paidRaw)) {
    console.log("Payment already confirmed for", bookingId, "- not cancelling");
    return Response.json({ received: true });
  }

  // Verify via YooKassa read-only GET
  if (process.env.TEST_MODE !== "true") {
    const shopId = process.env.YOOKASSA_SHOP_ID || "";
    const secretKey = process.env.YOOKASSA_SECRET_KEY || "";
    let paymentData: any;
    try {
      paymentData = await verifyYooKassaPayment(object.id, shopId, secretKey);
    } catch (err) {
      console.error("YooKassa verification error on cancel:", err);
      return svc("Payment verification failed");
    }

    if (paymentData.status !== "canceled") {
      console.error("Payment status is", paymentData.status, "- not canceled");
      return Response.json({ error: "Payment not in canceled state" }, { status: 400 });
    }

    if (paymentData.id !== object.id) {
      console.error("Payment ID mismatch:", paymentData.id, "vs", object.id);
      return svc("Payment ID mismatch");
    }

    const metaBookingId = paymentData.metadata?.booking_id;
    if (!metaBookingId || metaBookingId !== bookingId) {
      console.error("Booking ID mismatch in YooKassa metadata:", metaBookingId, "vs", bookingId);
      return svc("Booking ID mismatch in payment metadata");
    }

    // Check expected order
    const expectedOrderRaw = await redis.get("booking:order:" + bookingId);
    if (!expectedOrderRaw) {
      console.error("No expected order found for booking", bookingId);
      return svc("No expected order found");
    }
    const expectedOrder: ExpectedOrder = typeof expectedOrderRaw === "string"
      ? JSON.parse(expectedOrderRaw)
      : expectedOrderRaw;

    if (expectedOrder.paymentId !== paymentData.id) {
      console.error("Payment ID mismatch with expected order:", expectedOrder.paymentId, "vs", paymentData.id);
      return svc("Payment ID mismatch with expected order");
    }
  }

  // Release slot if owned by this booking
  try {
    const dt = await getBookingDateTime(redis, bookingId);
    if (dt) {
      const freed = await releaseBookingSlot(redis, dt.date, dt.time, bookingId);
      console.log("Slot", dt.date, dt.time, "freed:", freed);
    }
  } catch (err) {
    console.error("Slot release error:", err);
    return svc("Slot release failed");
  }

  // Mark cancelled only after the slot was safely released.
  try {
    await saveCancelledState(redis, bookingId, paymentId);
  } catch {
    return svc("Redis error on save cancelled");
  }

  // Record event (idempotent via cancelled: marker)
  try {
    await addPaymentEvent(redis, bookingId, {
      type: "payment.canceled",
      paymentId,
      amount: String(object.amount?.value || "0"),
      currency: "RUB",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Failed to record cancel event:", err);
  }

  console.log("Cancel processed for booking", bookingId);
  return Response.json({ received: true });
}

async function handleRefund(body: any, redis: Redis): Promise<Response> {
  const object = body.object;
  if (!object) {
    return Response.json({ received: true });
  }

  const bookingId = esc(object.metadata?.booking_id || "unknown");
  const paymentId = esc(object.payment_id || object.id || "unknown");
  const refundAmount = object.amount?.value || "0";
  const refundCurrency = object.amount?.currency || "RUB";

  console.log("Refund succeeded:", { bookingId, paymentId, refundAmount });

  // Must have an existing confirmed payment to refund
  let paidRaw: unknown;
  try {
    paidRaw = await redis.get("paid:" + bookingId);
  } catch {
    return svc("Redis error");
  }

  if (!isPaidPaymentValue(paidRaw)) {
    console.error("No confirmed payment found for booking", bookingId, "- cannot refund");
    return Response.json({ error: "No confirmed payment to refund" }, { status: 400 });
  }

  const existingState = parsePaymentState(paidRaw);
  if (existingState?.status === "refunded") {
    console.log("Refund already recorded for booking", bookingId, "- idempotent skip");
    return Response.json({ received: true });
  }

  // Record the original succeeded event if not yet recorded (migration safety)
  if (existingState && !(await hasEvent(redis, bookingId, "payment.succeeded"))) {
    try {
      await addPaymentEvent(redis, bookingId, {
        type: "payment.succeeded",
        paymentId: existingState.refundPaymentId || paymentId,
        amount: refundAmount,
        currency: refundCurrency,
        timestamp: existingState.paidAt || new Date().toISOString(),
      });
    } catch (err) {
      console.error("Failed to backfill succeeded event:", err);
    }
  }

  if (process.env.TEST_MODE !== "true") {
    const shopId = process.env.YOOKASSA_SHOP_ID || "";
    const secretKey = process.env.YOOKASSA_SECRET_KEY || "";
    let paymentData: any;
    try {
      paymentData = await verifyYooKassaPayment(object.payment_id || object.id, shopId, secretKey);
    } catch (err) {
      console.error("YooKassa verification error on refund:", err);
      return svc("Payment verification failed");
    }

    // The original payment must be succeeded (or refund leaves it succeeded)
    if (paymentData.status !== "succeeded") {
      console.error("Payment status is", paymentData.status, "- expected succeeded for refund");
      return Response.json({ error: "Payment not in succeeded state for refund" }, { status: 400 });
    }

    if (paymentData.paid !== true) {
      console.error("Payment is not marked as paid - cannot refund");
      return svc("Payment is not marked as paid");
    }

    const metaBookingId = paymentData.metadata?.booking_id;
    if (!metaBookingId || metaBookingId !== bookingId) {
      console.error("Booking ID mismatch in YooKassa metadata for refund:", metaBookingId, "vs", bookingId);
      return svc("Booking ID mismatch in payment metadata");
    }

    // If YooKassa returns refunds array, verify our refund exists and is succeeded
    if (Array.isArray(paymentData.refunds)) {
      const matchingRefund = paymentData.refunds.find(
        (r: any) => r.id === (object.id) && r.status === "succeeded"
      );
      if (!matchingRefund) {
        console.error("Refund", object.id, "not found in YooKassa refunds or not succeeded");
        return svc("Refund not confirmed by YooKassa");
      }
    }

    // Check expected order
    const expectedOrderRaw = await redis.get("booking:order:" + bookingId);
    if (!expectedOrderRaw) {
      console.error("No expected order found for booking", bookingId);
      return svc("No expected order found");
    }
    const expectedOrder: ExpectedOrder = typeof expectedOrderRaw === "string"
      ? JSON.parse(expectedOrderRaw)
      : expectedOrderRaw;

    if (expectedOrder.paymentId !== (object.payment_id || object.id)) {
      console.error("Payment ID mismatch with expected order:", expectedOrder.paymentId, "vs", object.payment_id || object.id);
      return svc("Payment ID mismatch with expected order");
    }
  }

  // Save refund state (does NOT delete the confirmed payment history, does NOT release slot)
  try {
    await saveRefundState(redis, bookingId, paymentId, refundAmount, refundCurrency, existingState?.paidAt);
  } catch {
    return svc("Redis error on save refund state");
  }

  console.log("Refund processed for booking", bookingId, "refundPaymentId:", paymentId);
  return Response.json({ received: true });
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

    if (event === "payment.canceled") {
      return handleCanceled(body, redis);
    }

    if (event === "refund.succeeded") {
      return handleRefund(body, redis);
    }

    if (event !== "payment.succeeded" || object?.status !== "succeeded") {
      return Response.json({ received: true });
    }

    const bookingId = esc(object.metadata?.booking_id || "unknown")
    const paymentId = esc(object.id)
    const amount = object.amount?.value
    let patientEmail = esc(object.metadata?.patient_email || "не указан")
    const description = esc(object.description || "Консультация")

    console.log("Payment succeeded:", { bookingId, paymentId, amount })

    if (process.env.TEST_MODE !== "true") {
      const shopId = process.env.YOOKASSA_SHOP_ID || "";
      const secretKey = process.env.YOOKASSA_SECRET_KEY || "";
      let paymentData: any;
      try {
        paymentData = await verifyYooKassaPayment(object.id, shopId, secretKey);
      } catch (err) {
        console.error("YooKassa verification error:", err);
        return svc("Payment verification failed");
      }

      if (paymentData.status !== "succeeded") {
        console.error("Payment status is", paymentData.status, "- not succeeded");
        return Response.json({ error: "Payment not in succeeded state" }, { status: 400 });
      }

      if (paymentData.paid !== true) {
        return svc("Payment is not marked as paid");
      }

      if (paymentData.id !== object.id) {
        console.error("Payment ID mismatch:", paymentData.id, "vs", object.id);
        return svc("Payment ID mismatch");
      }

      const metaBookingId = paymentData.metadata?.booking_id;
      if (!metaBookingId || metaBookingId !== bookingId) {
        console.error("Booking ID mismatch in YooKassa metadata:", metaBookingId, "vs", bookingId);
        return svc("Booking ID mismatch in payment metadata");
      }

      const expectedOrderRaw = await redis.get(`booking:order:${bookingId}`);
      if (!expectedOrderRaw) {
        console.error("No expected order found for booking", bookingId);
        return svc("No expected order found");
      }
      const expectedOrder: ExpectedOrder = typeof expectedOrderRaw === "string"
        ? JSON.parse(expectedOrderRaw)
        : expectedOrderRaw;

      if (expectedOrder.paymentId !== paymentData.id) {
        console.error("Payment ID mismatch with expected order:", expectedOrder.paymentId, "vs", paymentData.id);
        return svc("Payment ID mismatch with expected order");
      }

      const actualAmount = paymentData.amount?.value;
      const actualCurrency = paymentData.amount?.currency;
      const expectedAmount = Number(expectedOrder.amount).toFixed(2);
      if (actualAmount !== expectedAmount || actualCurrency !== "RUB") {
        console.error("Amount/currency mismatch:", actualAmount, actualCurrency, "expected:", expectedAmount, "RUB");
        return svc("Amount or currency mismatch");
      }

      if (paymentData.metadata?.patient_email !== expectedOrder.email) {
        return svc("Patient email mismatch");
      }
      patientEmail = expectedOrder.email;
    }

    let existingRaw: unknown;
    try {
      existingRaw = await redis.get(`paid:${bookingId}`);
    } catch {
      console.error("Redis get failed for", bookingId);
      return svc("Redis error");
    }

    if (existingRaw === "1") {
      console.log("Legacy paid flag for", bookingId, "- acknowledging");
      return Response.json({ received: true });
    }

    const existing = parsePaymentState(existingRaw);

    // If already refunded, don't re-process as succeeded
    if (existing?.status === "refunded") {
      console.log("Booking", bookingId, "is refunded - not re-processing payment");
      return Response.json({ received: true });
    }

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
      // Record payment.succeeded event (once, after idempotency check)
      if (!(await hasEvent(redis, bookingId, "payment.succeeded"))) {
        try {
          await addPaymentEvent(redis, bookingId, {
            type: "payment.succeeded",
            paymentId,
            amount: String(amount || ""),
            currency: "RUB",
            timestamp: new Date().toISOString(),
          });
        } catch (err) {
          console.error("Failed to record payment event:", err);
        }
      }

      const state: PaymentState = existing || {
        status: "partial",
        paidAt: new Date().toISOString(),
        telegram: null,
        emailPatient: null,
        emailDoctor: null,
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
              <p><b>Инструкция:</b> ссылка отправлена пациенту; используйте её для входа в назначенное время.</p>`,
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
