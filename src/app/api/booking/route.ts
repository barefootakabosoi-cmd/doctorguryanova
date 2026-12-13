import { previewGuard } from '@/lib/preview-guard';
import { NextRequest } from "next/server"
import { Redis } from "@upstash/redis"
import { sendTelegramMessage, sendEmail } from "@/lib/notify"
import { esc } from "@/lib/utils"
import { getWorkingHoursForDate } from "@/lib/schedule"
import { parseBody, bookingSchema, honeypotReject } from "@/lib/validation";
import { generateBookingId, createBookingAccess, computeSlotTTL } from "@/lib/booking-security";
import { checkRateLimit, clientIp, hashIP } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
})

export async function POST(request: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    if (!process.env.KV_REST_API_URL) {
      return Response.json({ error: "KV not configured" }, { status: 503 });
    }

    const ip = clientIp(request);
    const rl = await checkRateLimit(redis, `booking:${hashIP(ip)}`, 5, 60_000);
    if (!rl.allowed) {
      return Response.json(
        { error: `Слишком много запросов. Повторите через ${rl.retryAfter} сек.` },
        { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
      );
    }

    const parsed = await parseBody(request, bookingSchema)
    if (!parsed.ok) return parsed.response
    const body = parsed.data
    const { date, time, consent } = body
    const direction = esc(body.direction)
    const symptoms = esc(body.symptoms)
    const name = esc(body.name)
    const phone = esc(body.phone)
    const email = typeof body.email === "string" ? esc(body.email) : undefined

    const hp = honeypotReject(body);
    if (hp) return hp;

    if (!direction || !date || !time || !name || !phone || !consent) {
      return Response.json({ error: "Заполните обязательные поля и дайте согласие" }, { status: 400 })
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return Response.json({ error: "Некорректный формат даты" }, { status: 400 })
    }

    const [y, m, d] = date.split("-").map(Number);
    const reqDate = new Date(Date.UTC(y, m - 1, d));
    const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));

    if (reqDate < today) {
      return Response.json({ error: "Нельзя записаться на прошедшую дату" }, { status: 400 })
    }

    const now = new Date();
    if (reqDate.getTime() === today.getTime()) {
      const [hh, mm] = time.split(":").map(Number);
      const requestTime = new Date(Date.UTC(y, m - 1, d, hh, mm));
      if (requestTime <= now) {
        return Response.json({ error: "Нельзя записаться на прошедшее время" }, { status: 400 })
      }
    }

    const allowedHours = getWorkingHoursForDate(date);
    if (!allowedHours.includes(time)) {
      return Response.json({ error: "Выбранное время недоступно для записи" }, { status: 400 })
    }

    const isTestMode = process.env.TEST_MODE === "true";

    if (isTestMode) {
      const requestId = "RQ-" + generateBookingId().slice(3);

      const tgOk = await sendTelegramMessage(
        `📝 Новая заявка (не подтверждена)\n\n👤 ${name}\n📞 ${phone}\n📧 ${email || "не указан"}\n📋 ${direction}\n📅 ${date} в ${time}\n🆔 ${requestId}\n📝 ${symptoms || "нет жалоб"}`
      );
      const emailOk = await sendEmail({
        subject: `Заявка: ${name} — ${direction} (не подтверждена)`,
        html: `
          <h2>Новая заявка на консультацию (не подтверждена)</h2>
          <p><b>Пациент:</b> ${name}</p>
          <p><b>Телефон:</b> ${phone}</p>
          <p><b>Email:</b> ${email || "не указан"}</p>
          <p><b>Направление:</b> ${direction}</p>
          <p><b>Желаемая дата и время:</b> ${date} в ${time}</p>
          <p><b>Симптомы:</b> ${symptoms || "не указаны"}</p>
          <p><b>ID заявки:</b> ${requestId}</p>
          <p><i>Пациент не оплатил — свяжитесь с ним для подтверждения.</i></p>
        `,
      });

      if (!tgOk && !emailOk) {
        return Response.json(
          { error: "Не удалось доставить уведомление. Попробуйте позже." },
          { status: 502 }
        );
      }

      return Response.json({ requestOnly: true, id: requestId });
    }

    const bookingId = generateBookingId()
    const slotKey = `booking:${date}:${time}`
    const slotTTL = computeSlotTTL(date, time);

    const acquired = await redis.set(slotKey, bookingId, { nx: true, ex: slotTTL })
    if (!acquired) {
      return Response.json(
        { error: "Это время уже занято. Выберите другое." },
        { status: 409 }
      )
    }

    let rollback = true;
    try {
      const accessToken = await createBookingAccess(redis, bookingId);

      await redis.set(`booking:details:${bookingId}`, JSON.stringify({
        serviceId: body.direction,
        date,
        time,
      }), { ex: 86400 * 90 });

      const tgOk = await sendTelegramMessage(
        `🩺 Новая запись\n\n👤 ${name}\n📞 ${phone}\n📧 ${email || "не указан"}\n📋 ${direction}\n📅 ${date} в ${time}\n🆔 ${bookingId}\n📝 ${symptoms || "нет жалоб"}`
      );
      const emailOk = await sendEmail({
        subject: `Новая запись: ${name} — ${direction}`,
        html: `
          <h2>Новая запись на консультацию</h2>
          <p><b>Пациент:</b> ${name}</p>
          <p><b>Телефон:</b> ${phone}</p>
          <p><b>Email:</b> ${email || "не указан"}</p>
          <p><b>Направление:</b> ${direction}</p>
          <p><b>Дата и время:</b> ${date} в ${time}</p>
          <p><b>Симптомы:</b> ${symptoms || "не указаны"}</p>
          <p><b>ID брони:</b> ${bookingId}</p>
        `,
      });

      if (!tgOk && !emailOk) {
        try {
          const owner = await redis.get(slotKey);
          if (owner === bookingId) await redis.del(slotKey);
          await redis.del(`token:${bookingId}`);
          await redis.del(`booking:details:${bookingId}`);
        } catch (rollbackError) {
          console.error("Booking rollback failed:", rollbackError);
        }
        return Response.json(
          { error: "Не удалось доставить уведомление. Попробуйте позже." },
          { status: 502 }
        );
      }

      rollback = false;
      return Response.json({ success: true, id: bookingId, accessToken })
    } finally {
      if (rollback) {
        try {
          const owner = await redis.get(slotKey);
          if (owner === bookingId) await redis.del(slotKey);
          await redis.del(`token:${bookingId}`);
          await redis.del(`booking:details:${bookingId}`);
        } catch (rollbackError) {
          console.error("Booking rollback failed:", rollbackError);
        }
      }
    }
  } catch (error) {
    console.error("Booking error:", error)
    return Response.json({ error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
