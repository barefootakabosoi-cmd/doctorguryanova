# API — doctorguryanova.ru

## POST /api/booking

Создание записи на консультацию. Слот атомарно занимается через Redis SET NX.

**Request:**
```json
{
  "name": "Иван Иванов",
  "phone": "+7 (916) 123-45-67",
  "email": "ivan@example.com",
  "direction": "nevro",
  "date": "2026-08-01",
  "time": "14:00",
  "symptoms": "Головные боли, бессонница",
  "consent": true
}
```

**Response 200:**
```json
{
  "success": true,
  "id": "NM-uuid",
  "accessToken": "uuid"
}
```

**Side effects:**
- Redis: `booking:{date}:{time}` (NX, 409 при занято), `token:{bookingId}` (SHA-256), `booking:details:{bookingId}` (serviceId/date/time)
- Telegram + email уведомления

---

## POST /api/payment/create

Создание платежа. Требует accessToken, проверяет подмену serviceId и использует bookingId как стабильный Idempotence-Key.

**Request:**
```json
{
  "serviceId": "nevro",
  "bookingId": "NM-uuid",
  "returnUrl": "https://doctorguryanova.ru/payment/success?bookingId=...&accessToken=...",
  "email": "ivan@example.com",
  "accessToken": "uuid"
}
```

**Response 200 (TEST_MODE):**
```json
{
  "paymentUrl": "/payment/success?bookingId=...&accessToken=...",
  "paymentId": "NM-uuid",
  "testMode": true,
  "jitsiLink": "https://meet.jit.si/..."
}
```

**Response 200 (ЮKassa):**
```json
{
  "paymentUrl": "https://yoomoney.ru/checkout/payments/...",
  "paymentId": "pi_..."
}
```

---

## POST /api/payment/webhook

Webhook от ЮKassa. Idempotent: повтор уведомления не дублирует побочные эффекты.
При сбое Redis/SMTP/Telegram/Jitsi возвращает 503 с Retry-After; 200 только для успешно завершённых или legacy-уже-обработанных.

**Request:**
```json
{
  "event": "payment.succeeded",
  "object": {
    "id": "pi_...",
    "status": "succeeded",
    "amount": { "value": "3500.00", "currency": "RUB" },
    "metadata": { "booking_id": "NM-uuid", "patient_email": "ivan@example.com" }
  }
}
```

**Response codes:**
- 200 — completed, legacy-уже-обработан, не-succeeded событие
- 503 — внутренний сбой (не acquired lock, Redis error, Telegram/SMTP вернул false)
- 401 — неверная авторизация

---

## POST /api/marketing/wordstat

Admin-protected. См. `MARKETING_SETUP.md`.

---

## Environment Variables

| Переменная | Куда | Статус |
|-----------|------|--------|
| `NEXT_PUBLIC_YANDEX_METRIKA_ID` | Браузер | Проверить в Vercel |
| `YANDEX_DIRECT_TOKEN` | Сервер | Проверить в Vercel |
| `YOOKASSA_SHOP_ID` | Сервер | Happy path подтверждён владельцем |
| `YOOKASSA_SECRET_KEY` | Сервер | Happy path подтверждён владельцем |
| `TELEGRAM_BOT_TOKEN` | Сервер | Уведомления подтверждены владельцем |
| `TELEGRAM_CHAT_ID` | Сервер | Уведомления подтверждены владельцем |
| `CRON_SECRET` | Сервер | Проверить в Vercel |
| `ADMIN_API_SECRET` | Сервер | Проверить в Vercel |
| `TELEGRAM_WEBHOOK_SECRET` | Сервер | Проверить в Vercel |
| `GIGACHAT_CLIENT_ID` | Сервер | Проверить в Vercel |
| `GIGACHAT_CLIENT_SECRET` | Сервер | Проверить в Vercel |
| `GOOGLE_VERIFICATION_CODE` | Сервер | Проверить в Vercel |
| `TEST_MODE` | Сервер | В Production не задавать |
| `SMTP_HOST` | Сервер | Проверить в Vercel |
| `SMTP_PORT` | Сервер | Проверить в Vercel |
| `SMTP_USER` | Сервер | Проверить в Vercel |
| `DOCTOR_EMAIL` | Сервер | Проверить в Vercel |

## Внешние API

### Telegram Bot API
- `POST https://api.telegram.org/bot<TOKEN>/sendMessage`
- Webhook: `POST /api/telegram/webhook` (TELEGRAM_WEBHOOK_SECRET)

### ЮKassa API
- `POST https://api.yookassa.ru/v3/payments`
- Auth: Basic (shopId:secretKey)

### Яндекс.Директ (Wordstat)
- `POST https://api.direct.yandex.com/json/v501/keywordsresearch`
- Auth: Bearer YANDEX_DIRECT_TOKEN
- Read-only: hasSearchVolume, YES/NO forecast

### Jitsi Meet
- `https://meet.jit.si/guryanova-{random8}#config...`
- No API key required

### GigaChat
- `POST https://gigachat.devices.sberbank.ru/api/v1/chat/completions`
- OAuth 2.0 Client Credentials (Basic auth с base64-decoded secret)

---
*Последнее обновление: 12 декабря 2026*
