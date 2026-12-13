import { previewGuard } from '@/lib/preview-guard';
import { NextRequest } from "next/server"
import { sendTelegramMessage, sendEmail } from "@/lib/notify"
import { getService } from "@/lib/services"
import { esc } from "@/lib/utils"
import { Redis } from "@upstash/redis"
import { parseBody, paymentCreateSchema } from "@/lib/validation";
import { verifyAccessToken, checkTestMode } from "@/lib/booking-security";
import { checkRateLimit, clientIp, hashIP } from "@/lib/rate-limit";
import { buildJitsiLink, getOrCreateJitsiRoom, isPaymentCancelled, saveExpectedOrder } from "@/lib/payment-webhook";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
})

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    checkTestMode();

    if (!process.env.KV_REST_API_URL) {
      return Response.json({ error: "KV not configured" }, { status: 503 });
    }

    const ip = clientIp(request);
    const rl = await checkRateLimit(redis, `payment:${hashIP(ip)}`, 5, 60_000);
    if (!rl.allowed) {
      return Response.json(
        { error: `Слишком много запросов. Повторите через ${rl.retryAfter} сек.` },
        { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
      );
    }

    const parsed = await parseBody(request, paymentCreateSchema)
    if (!parsed.ok) return parsed.response
    const { serviceId, returnUrl, bookingId, email, accessToken } = parsed.data

    const valid = await verifyAccessToken(redis, bookingId, accessToken);
    if (!valid) {
      return Response.json({ error: "Недействительный токен доступа" }, { status: 403 });
    }

    // Reject if this booking already has a cancelled payment
    if (await isPaymentCancelled(redis, bookingId)) {
      return Response.json({ error: "Платёж для этой записи был отменён. Создайте новую запись." }, { status: 400 });
    }

    const detailsRaw = await redis.get(`booking:details:${bookingId}`);
    if (!detailsRaw) {
      return Response.json({ error: "Запись не найдена или устарела" }, { status: 404 });
    }
    const details = typeof detailsRaw === "string" ? JSON.parse(detailsRaw) : detailsRaw;
    if (details.serviceId !== serviceId) {
      return Response.json({ error: "Услуга не соответствует записи" }, { status: 400 });
    }
    if (!details.email) {
      return Response.json({ error: "Email отсутствует в записи" }, { status: 400 });
    }
    if (details.email !== email) {
      return Response.json({ error: "Email не соответствует записи" }, { status: 400 });
    }

    if (returnUrl) {
      const siteUrl = (process.env.SITE_URL || "https://doctorguryanova.ru").replace(/\/+$/, "");
      try {
        const parsedUrl = new URL(returnUrl);
        if (parsedUrl.origin !== siteUrl) {
          return Response.json({ error: "Недопустимый returnUrl" }, { status: 400 });
        }
      } catch {
        return Response.json({ error: "Некорректный returnUrl" }, { status: 400 });
      }
    }

    const service = getService(String(serviceId || ""))
    if (!service) {
      return Response.json(
        { error: "Неизвестная услуга. Выберите услугу из списка." },
        { status: 400 }
      )
    }
    const amount = service.price
    const description = service.name
    const paymentMetadata: Record<string, string> = { booking_id: bookingId, patient_email: email };
    const attribution = details.attribution;
    if (attribution && typeof attribution === "object") {
      for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "yclid", "landingPage"]) {
        const value = attribution[key];
        if (typeof value === "string") paymentMetadata[key] = value.slice(0, 200);
      }
    }

    if (process.env.TEST_MODE === "true") {
      const room = await getOrCreateJitsiRoom(redis, bookingId);
      const jitsiLink = buildJitsiLink(room);

      try {
        await sendTelegramMessage(
`<b>🧪 ТЕСТОВАЯ ОПЛАТА (не реальные деньги)</b>

💰 <b>Сумма:</b> ${amount} ₽
👤 <b>Услуга:</b> ${description}
📧 <b>Почта:</b> ${esc(email || "не указан")}
🆔 <b>ID:</b> <code>${esc(bookingId)}</code>

<b>🔽 ДЕЙСТВИЯ ВРАЧА:</b>
1️⃣ Сохраните ссылку
2️⃣ Отправьте пациенту за 10 минут до приёма
3️⃣ Нажмите сами, чтобы войти как врач

🔗 <a href="${jitsiLink}"><b>ОТКРЫТЬ КОНСУЛЬТАЦИЮ</b></a>

<i>⚠️ Это тест — деньги не списаны!</i>`,
          { disablePreview: true }
        )
      } catch (e) { console.error("Test Telegram error:", e) }

      if (email) {
        try {
          await sendEmail({
            fromName: "Гурьянова В.А.",
            to: email,
            subject: "Тестовая ссылка на консультацию",
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="color: #0f766e;">Тестовый режим</h2>
                <p>Услуга: ${description}</p>
                <p>Сумма: <b>${amount} ₽</b> (тест — деньги не списаны)</p>
                <div style="margin: 24px 0;">
                  <a href="${jitsiLink}" style="background: #0d9488; color: #fff; padding: 14px 28px; border-radius: 8px; text-decoration: none; display: inline-block; font-weight: bold;">
                    Присоединиться к консультации
                  </a>
                </div>
                <p style="color: #666; font-size: 14px;">
                  Откройте ссылку в Chrome или Firefox за 5 минут до начала.<br>
                  Разрешите доступ к камере и микрофону.
                </p>
              </div>`,
          })
        } catch (e) { console.error("Test email error:", e) }
      }

      await redis.set(`paid:${bookingId}`, 'true');

      return Response.json({
        paymentUrl: `${returnUrl}&test=1`,
        paymentId: bookingId,
        testMode: true,
        jitsiLink,
      })
    }

    const shopId = process.env.YOOKASSA_SHOP_ID
    const secretKey = process.env.YOOKASSA_SECRET_KEY

    if (!shopId || !secretKey) {
      return Response.json(
        { error: "ЮKassa не настроена. Обратитесь к администратору сайта." },
        { status: 503 }
      )
    }

    const res = await fetch("https://api.yookassa.ru/v3/payments", {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(`${shopId}:${secretKey}`).toString("base64"),
        "Idempotence-Key": bookingId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: { value: amount.toFixed(2), currency: "RUB" },
        capture: true,
        confirmation: { type: "redirect", return_url: returnUrl },
        description,
        metadata: paymentMetadata,
        receipt: {
          customer: { email },
          items: [{
            description: description,
            quantity: "1.00",
            amount: { value: amount.toFixed(2), currency: "RUB" },
            vat_code: 1,
          }],
        },
      }),
    })

    const data = await res.json()

    if (!res.ok) {
      console.error("YooKassa error:", data)
      return Response.json(
        { error: data.description || "Ошибка при создании платежа. Попробуйте позже." },
        { status: 400 }
      )
    }

    // If YooKassa returned an existing canceled payment for this Idempotence-Key, reject
    if (data.status === "canceled") {
      console.error("YooKassa returned canceled payment for booking", bookingId, "paymentId", data.id);
      return Response.json(
        { error: "Этот платёж был отменён. Создайте новую запись." },
        { status: 400 }
      )
    }

    await saveExpectedOrder(redis, bookingId, {
      bookingId,
      paymentId: data.id,
      serviceId,
      amount,
      currency: "RUB",
      email,
      createdAt: new Date().toISOString(),
    });

    return Response.json({
      paymentUrl: data.confirmation.confirmation_url,
      paymentId: data.id,
    })
  } catch (error: any) {
    if (error.status === 503) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    console.error("Payment create error:", error)
    return Response.json({ error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
