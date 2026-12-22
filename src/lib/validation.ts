import { z } from "zod";

/**
 * Серверные zod-схемы для всех POST-роутов.
 * Валидация входа — единая точка: схема -> данные либо 400 с сообщением.
 */
export async function parseBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: Response }> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return {
      ok: false,
      response: Response.json({ error: "Некорректный JSON" }, { status: 400 }),
    };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message || "Некорректные данные";
    return {
      ok: false,
      response: Response.json({ error: msg }, { status: 400 }),
    };
  }
  return { ok: true, data: parsed.data };
}

export function honeypotReject(body: { website?: string }): Response | null {
  if (body.website && body.website.trim().length > 0) {
    return Response.json({ error: "Обнаружен бот" }, { status: 400 });
  }
  return null;
}

const phoneUa = z
  .string()
  .min(10, "Введите телефон")
  .max(20, "Слишком длинный номер телефона")
  .refine((val) => val.replace(/\D/g, "").length >= 10, {
    message: "В номере телефона должно быть минимум 10 цифр",
  });

/** POST /api/booking */
export const bookingSchema = z.object({
  direction: z.string().min(1, "Выберите направление").max(100),
  date: z.string().min(1, "Выберите дату").max(10),
  time: z.string().min(1, "Выберите время").max(5),
  // Анкета пациента
  reason: z.string().min(1, "Укажите причину обращения").max(3000),
  complaints: z.string().min(1, "Опишите основные жалобы").max(5000),
  duration: z.string().max(1000, "Слишком длинное описание").optional(),
  diagnoses: z.string().max(2000, "Слишком длинное описание").optional(),
  medications: z.string().max(2000, "Слишком длинное описание").optional(),
  examinations: z.string().max(2000, "Слишком длинное описание").optional(),
  additional: z.string().max(3000, "Слишком длинное описание").optional(),
  name: z.string().min(2, "Введите имя (минимум 2 символа)").max(100),
  phone: phoneUa,
  email: z.string().min(1, "Введите email для подтверждения").email("Некорректный email"),
  consent: z.boolean().refine((v) => v === true, { message: "Требуется согласие на обработку данных" }),
  attribution: z.object({
    utm_source: z.string().max(200).optional(),
    utm_medium: z.string().max(200).optional(),
    utm_campaign: z.string().max(200).optional(),
    utm_content: z.string().max(200).optional(),
    utm_term: z.string().max(200).optional(),
    yclid: z.string().max(200).optional(),
    landingPage: z.string().max(200).regex(/^\//).optional(),
  }).optional(),
  website: z.string().optional(), // honeypot
});

/** POST /api/payment/create */
export const paymentCreateSchema = z.object({
  serviceId: z.string().min(1).max(50),
  returnUrl: z.string().url().optional(),
  bookingId: z.string().min(1).max(64),
  email: z.string().min(1, "Введите email для подтверждения").email("Некорректный email"),
  accessToken: z.string().min(1, "accessToken required"),
});

/** POST /api/ai/generate */
export const aiGenerateSchema = z.object({
  topic: z.string().min(1, "Укажите topic").max(500),
  template: z.enum(["blog", "telegram", "dzen", "vc"]).default("blog"),
});

/** POST /api/content/generate */
export const contentGenerateSchema = z
  .object({
    topic: z.string().max(500).optional(),
    keyword: z.string().max(200).optional(),
    random: z.boolean().optional(),
  })
  .refine((d) => d.topic || d.keyword || d.random, {
    message: "Укажите topic, keyword или random=true",
  });
