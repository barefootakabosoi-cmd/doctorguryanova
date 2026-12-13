import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { getSchedule, setSchedule } from "@/lib/schedule-store";
import { scheduleSettingsSchema, generateSlotsForDate, getMoscowDateString } from "@/lib/schedule";
import { isPaidPaymentValue } from "@/lib/payment-webhook";
import { parseBody } from "@/lib/validation";

export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

/** Вспомогательный тип для занятого слота */
interface OccupiedSlot {
  date: string;
  time: string;
  bookingId: string;
}

/**
 * GET /api/admin/schedule
 * Возвращает настройки расписания + занятые слоты на ближайшие дни.
 */
export async function GET() {
  if (!process.env.KV_REST_API_URL) {
    return NextResponse.json({ error: "KV not configured" }, { status: 503 });
  }

  try {
    const settings = await getSchedule(redis);

    // Собираем занятые слоты на ближайшие 30 дней
    const occupied: OccupiedSlot[] = [];
    const today = new Date(`${getMoscowDateString(new Date())}T00:00:00Z`);

    for (let i = 0; i < 30; i++) {
      const d = new Date(today);
      d.setUTCDate(d.getUTCDate() + i);
      const dateStr = d.toISOString().slice(0, 10);

      const result = generateSlotsForDate(settings, dateStr);
      if (result.slots.length === 0) continue;

      // Проверяем занятость через pipeline
      const pipeline = redis.pipeline();
      const slotTimes: string[] = [];
      for (const slot of result.slots) {
        slotTimes.push(slot.time);
        pipeline.get(`booking:${dateStr}:${slot.time}`);
      }

      let results: unknown[];
      try {
        results = await pipeline.exec();
      } catch {
        continue;
      }

      for (let j = 0; j < results.length; j++) {
        if (results[j]) {
          occupied.push({
            date: dateStr,
            time: slotTimes[j],
            bookingId: String(results[j]),
          });
        }
      }
    }

    return NextResponse.json({ settings, occupied });
  } catch (err) {
    console.error("Admin schedule GET error:", err);
    return NextResponse.json({ error: "Внутренняя ошибка сервера" }, { status: 500 });
  }
}

/**
 * PUT /api/admin/schedule
 * Сохраняет настройки расписания.
 * Перед сохранением проверяет, не конфликтует ли новое расписание с оплаченными записями.
 */
export async function PUT(request: NextRequest) {
  if (!process.env.KV_REST_API_URL) {
    return NextResponse.json({ error: "KV not configured" }, { status: 503 });
  }

  try {
    const parsed = await parseBody(request, scheduleSettingsSchema);
    if (!parsed.ok) return parsed.response;

    const newSettings = parsed.data as import("@/lib/schedule").ScheduleSettings;

    // Проверка конфликтов с оплаченными записями
    const conflicts: { date: string; time: string; bookingId: string }[] = [];

    // Ищем все paid-записи (сканируем ключи paid:*)
    let cursor = "0";
    do {
      const scanResult = await redis.scan(cursor, { match: "paid:*", count: 100 });
      cursor = scanResult[0];
      const paidKeys = scanResult[1];

      for (const paidKey of paidKeys) {
        const bookingId = paidKey.replace("paid:", "");
        if (!bookingId) continue;

        const paidRaw = await redis.get(paidKey);
        if (!isPaidPaymentValue(paidRaw)) continue;

        // Получаем детали брони
        let detailsRaw: unknown;
        try {
          detailsRaw = await redis.get(`booking:details:${bookingId}`);
        } catch {
          throw new Error(`Unable to verify paid booking ${bookingId}`);
        }

        if (!detailsRaw) continue;

        // Безопасный парсинг JSON из Upstash
        let details: { date?: string; time?: string } | null = null;
        if (typeof detailsRaw === "string") {
          try {
            details = JSON.parse(detailsRaw);
          } catch {
            continue;
          }
        } else if (typeof detailsRaw === "object" && detailsRaw !== null) {
          details = detailsRaw as { date?: string; time?: string };
        }

        if (!details || !details.date || !details.time) continue;
        if (details.date < getMoscowDateString(new Date())) continue;

        // Проверяем, доступен ли этот слот по новому расписанию
        const result = generateSlotsForDate(newSettings, details.date);
        const slotAvailable = result.slots.some((s) => s.time === details.time);

        if (!slotAvailable) {
          conflicts.push({
            date: details.date,
            time: details.time,
            bookingId,
          });
        }
      }
    } while (cursor !== "0");

    if (conflicts.length > 0) {
      return NextResponse.json(
        {
          error: "Новое расписание конфликтует с оплаченными записями",
          conflicts,
        },
        { status: 409 }
      );
    }

    // Сохраняем
    await setSchedule(redis, newSettings);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Admin schedule PUT error:", err);
    return NextResponse.json({ error: "Внутренняя ошибка сервера" }, { status: 500 });
  }
}
