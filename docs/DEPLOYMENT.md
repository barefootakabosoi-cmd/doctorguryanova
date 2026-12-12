# Деплой — doctorguryanova.ru

## Vercel (основной)

Автодеплой при push в `main`.

**Node.js version:** `22.12.0` (engines в package.json, CI и Vercel)

### Environment Variables

Добавить в Vercel Dashboard → Project → Settings → Environment Variables:

```
NEXT_PUBLIC_YANDEX_METRIKA_ID=     # ID счётчика Яндекс.Метрики
YANDEX_METRIKA_TOKEN=              # OAuth Яндекс.Метрики
YANDEX_METRIKA_COUNTER_ID=         # Числовой ID счётчика
YANDEX_DIRECT_TOKEN=               # OAuth Яндекс.Директ (Wordstat)
YANDEX_VERIFICATION_CODE=4d3ba462f450909b
GOOGLE_VERIFICATION_CODE=          # content из HTML-тега Google Search Console
TELEGRAM_BOT_TOKEN=                # Из @BotFather
TELEGRAM_CHAT_ID=-1003816509786
TELEGRAM_WEBHOOK_SECRET=           # Произвольная строка
TELEGRAM_ALLOWED_USER_IDS=         # Comma-separated Telegram user IDs
TELEGRAM_ALLOWED_CHAT_IDS=         # Comma-separated chat IDs
KV_REST_API_URL=                   # Upstash Redis REST URL
KV_REST_API_TOKEN=                 # Upstash Redis REST token
ADMIN_USER=admin
ADMIN_PASS=                        # Надёжный пароль
ADMIN_API_SECRET=                  # Произвольная строка (Bearer-токен для automation)
CRON_SECRET=                       # openssl rand -hex 32
GIGACHAT_CLIENT_ID=                # Из Sber
GIGACHAT_CLIENT_SECRET=            # Из Sber
GIGACHAT_SCOPE=GIGACHAT_API_PERS
GIGACHAT_CA_CERT=                  # Опциональный PEM доверенного CA
YOOKASSA_SHOP_ID=
YOOKASSA_SECRET_KEY=
SMTP_HOST=smtp.yandex.ru
SMTP_PORT=465
SMTP_USER=info@doctorguryanova.ru
SMTP_PASS=                         # Пароль приложения Яндекс
DOCTOR_EMAIL=info@doctorguryanova.ru
SITE_URL=https://doctorguryanova.ru
```

`TEST_MODE` в Production не задавать. После изменения переменных выполнить Redeploy.

## CI

`.github/workflows/ci.yml`:
- Node `22.12.0`
- `npm ci` → `npm run lint` → `npm test` → `npx tsc --noEmit` → `npm run build`

## Production audit

- `npm audit --omit=dev`: 0 vulnerabilities
- Полный `npm audit`: 5 moderate (ESLint 8 transitive chain, dev-only)

## Локальная разработка

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Проверки перед коммитом: `npm run lint`, `npm test`, `npx tsc --noEmit`, `npm run build`.

## VPS (альтернатива Vercel)

Использовать Node.js `22.12.0` или новее в рамках `engines`, затем:

```bash
npm ci
npm run build
npm run start
```

Next.js требует Node.js-сервер; `output: export` не настроен. TLS терминируется на reverse proxy, секреты передаются только через окружение сервера.

## Rollback

1. Vercel Dashboard → Deployments.
2. Выбрать предыдущий рабочий деплой.
3. Нажать «Promote to Production».

## DNS

| Тип | Имя | Значение |
|-----|-----|----------|
| A | @ | 76.76.21.21 (Vercel) |
| CNAME | www | cname.vercel-dns.com |

---
*Последнее обновление: 12 декабря 2026*
