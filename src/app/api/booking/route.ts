import { previewGuard } from '@/lib/preview-guard';
import { NextRequest } from "next/server"
import { Redis } from "@upstash/redis"
import { sendTelegramMessage, sendEmail } from "@/lib/notify"
import { esc } from "@/lib/utils"
import { getAvailableSlots, getSchedule } from "@/lib/schedule-store";
import { parseBody, bookingSchema, honeypotReject } from "@/lib/validation";
import { generateBookingId, createBookingAccess, computeSlotTTL } from "@/lib/booking-security";
import { checkRateLimit, clientIp, hashIP } from "@/lib/rate-limit";
import { createBookingRequest } from "@/lib/request-store";
import { getService } from "@/lib/services";

export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
})

function buildQuestionnaireBlock(body: any): string {
  const parts: string[] = [];
  if (body.reason) parts.push(`🎯 Причина: ${body.reason}`);
  if (body.complaints) parts.push(`🩺 Жалобы: ${body.complaints}`);
  if (body.duration) parts.push(`⏱ Длительность: ${body.duration}`);
  if (body.diagnoses) parts.push(`📋 Диагнозы: ${body.diagnoses}`);
  if (body.medications) parts.push(`💊 Препараты: ${body.medications}`);
  if (body.examinations) parts.push(`🔬 Обследования: ${body.examinations}`);
  if (body.additional) parts.push(`📝 Дополнительно: ${body.additional}`);
  return parts.join("\n");
}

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
    const name = esc(body.name)
    const phone = esc(body.phone)
    const email = esc(body.email)
    const reason = esc(body.reason || "")
    const complaints = esc(body.complaints || "")
    const duration = esc(body.duration || "")
    const diagnoses = esc(body.diagnoses || "")
    const medications = esc(body.medications || "")
    const examinations = esc(body.examinations || "")
    const additional = esc(body.additional || "")

    const hp = honeypotReject(body);
    if (hp) return hp;

    if (!direction || !date || !time || !name || !phone || !consent) {
      return Response.json({ error: "Заполните обязательные поля и дайте согласие" }, { status: 400 })
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return Response.json({ error: "Некорректный формат даты" }, { status: 400 })
    }

    const now = new Date();
    const [settings, available] = await Promise.all([
      getSchedule(redis),
      getAvailableSlots(redis, date, now),
    ]);
    if (!available.slots.some((slot) => slot.time === time)) {
      return Response.json({ error: "Выбранное время недоступно для записи" }, { status: 400 })
    }

    const isTestMode = process.env.TEST_MODE === "true";

    if (!isTestMode && !email) {
      return Response.json({ error: "Укажите email для подтверждения записи и оплаты" }, { status: 400 });
    }
    if (!isTestMode && !getService(body.direction)) {
      return Response.json({ error: "Неизвестная услуга. Выберите услугу из списка." }, { status: 400 });
    }

    const questionnaireBlock = buildQuestionnaireBlock(body);

    if (isTestMode) {
      const requestId = "RQ-" + generateBookingId().slice(3);
      await createBookingRequest(redis, {
        id: requestId,
        serviceId: body.direction,
        date,
        time,
        name,
        phone,
        email,
        reason,
        complaints,
        duration,
        diagnoses,
        medications,
        examinations,
        additional,
        attribution: body.attribution,
      });

      const tgOk = await sendTelegramMessage(
        `📝 Новая заявка (не подтверждена)\n\n👤 ${name}\n📞 ${phone}\n📧 ${email || "не указан"}\n📋 ${direction}\n📅 ${date} в ${time}\n🆔 ${requestId}\n${questionnaireBlock}`
      );
      const emailOk = await sendEmail({
        subject: `Заявка: ${name} — ${direction} (не подтверждена)`,
        html: `
          <h2>Новая заявка на консультацию (не подтверждена)</h2>
          <p><b>Пациент:</b> ${name}</p>
          <p><b>Телефон:</b> ${phone}</p>
          <p><b>Email:</b> ${email || "не указан"}</p>
          <p><b>Направление:</b> ${direction}</p>
          <p><b>Дата и время:</b> ${date} в ${time}</p>
          <p><b>Причина обращения:</b> ${reason}</p>
          <p><b>Жалобы:</b> ${complaints}</p>
          ${duration ? `<p><b>Длительность:</b> ${duration}</p>` : ""}
          ${diagnoses ? `<p><b>Диагнозы:</b> ${diagnoses}</p>` : ""}
          ${medications ? `<p><b>Препараты:</b> ${medications}</p>` : ""}
          ${examinations ? `<p><b>Обследования:</b> ${examinations}</p>` : ""}
          ${additional ? `<p><b>Дополнительно:</b> ${additional}</p>` : ""}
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
    const dayOfWeek = new Date(`${date}T12:00:00+03:00`).getUTCDay();
    const override = settings.overrides.find((item) => item.date === date);
    const durationMinutes = override?.durationMinutes
      ?? (override ? undefined : settings.days[dayOfWeek]?.durationMinutes)
      ?? settings.durationMinutes;
    const slotTTL = computeSlotTTL(date, time, durationMinutes);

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
        email,
        attribution: body.attribution,
        createdAt: new Date().toISOString(),
      }), { ex: 86400 * 90 });

      await createBookingRequest(redis, {
        id: bookingId,
        serviceId: body.direction,
        date,
        time,
        name,
        phone,
        email,
        reason,
        complaints,
        duration,
        diagnoses,
        medications,
        examinations,
        additional,
        attribution: body.attribution,
      });

      const tgOk = await sendTelegramMessage(
        `🩺 Новая запись (ожидает оплаты)\n\n👤 ${name}\n📞 ${phone}\n📧 ${email}\n📋 ${direction}\n📅 ${date} в ${time}\n🆔 ${bookingId}\n${questionnaireBlock}`
      );
      const emailOk = await sendEmail({
        subject: `Запись ожидает оплаты: ${name} — ${direction}`,
        html: `
          <h2>Новая запись на консультацию (ожидает оплаты)</h2>
          <p><b>Пациент:</b> ${name}</p>
          <p><b>Телефон:</b> ${phone}</p>
          <p><b>Email:</b> ${email || "не указан"}</p>
          <p><b>Направление:</b> ${direction}</p>
          <p><b>Дата и время:</b> ${date} в ${time}</p>
          <p><b>Причина обращения:</b> ${reason}</p>
          <p><b>Жалобы:</b> ${complaints}</p>
          ${duration ? `<p><b>Длительность:</b> ${duration}</p>` : ""}
          ${diagnoses ? `<p><b>Диагнозы:</b> ${diagnoses}</p>` : ""}
          ${medications ? `<p><b>Препараты:</b> ${medications}</p>` : ""}
          ${examinations ? `<p><b>Обследования:</b> ${examinations}</p>` : ""}
          ${additional ? `<p><b>Дополнительно:</b> ${additional}</p>` : ""}
          <p><b>ID брони:</b> ${bookingId}</p>
          <p><i>Запись будет подтверждена только после успешной оплаты.</i></p>
        `,
      });

      if (!tgOk && !emailOk) {
        try {
          const owner = await redis.get(slotKey);
          if (owner === bookingId) await redis.del(slotKey);
          await redis.del(`token:${bookingId}`);
          await redis.del(`booking:details:${bookingId}`);
          await redis.del(`request:details:${bookingId}`);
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
          await redis.del(`request:details:${bookingId}`);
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
