# Vercel Environment Variables — doctorguryanova.ru

Добавить: https://vercel.com/dashboard → Projects → doctorguryanova → Settings → Environment Variables

| Name | Value | Комментарий |
|------|-------|-------------|
| `NEXT_PUBLIC_YANDEX_METRIKA_ID` | | ID счётчика (браузерная) |
| `YANDEX_METRIKA_TOKEN` | | OAuth-токен API |
| `YANDEX_METRIKA_COUNTER_ID` | | Числовой ID |
| `YANDEX_DIRECT_TOKEN` | | OAuth Яндекс.Директ |
| `YANDEX_VERIFICATION_CODE` | `4d3ba462f450909b` | Яндекс.Вебмастер |
| `GOOGLE_VERIFICATION_CODE` | | Из HTML-тега Google Search Console |
| `TELEGRAM_BOT_TOKEN` | | Из @BotFather |
| `TELEGRAM_CHAT_ID` | `-1003816509786` | Группа уведомлений |
| `TELEGRAM_WEBHOOK_SECRET` | | Подпись webhook |
| `TELEGRAM_ALLOWED_USER_IDS` | | Comma-separated |
| `TELEGRAM_ALLOWED_CHAT_IDS` | | Comma-separated |
| `KV_REST_API_URL` | | Upstash Redis REST URL |
| `KV_REST_API_TOKEN` | | Upstash Redis REST token |
| `ADMIN_USER` | `admin` | |
| `ADMIN_PASS` | | Надёжный пароль |
| `ADMIN_API_SECRET` | | Bearer-токен automation |
| `CRON_SECRET` | | `openssl rand -hex 32` |
| `GIGACHAT_CLIENT_ID` | | Из Sber |
| `GIGACHAT_CLIENT_SECRET` | | Из Sber |
| `GIGACHAT_SCOPE` | `GIGACHAT_API_PERS` | |
| `GIGACHAT_CA_CERT` | | Опциональный PEM доверенного CA |
| `YOOKASSA_SHOP_ID` | | |
| `YOOKASSA_SECRET_KEY` | | |
| `SMTP_HOST` | `smtp.yandex.ru` | |
| `SMTP_PORT` | `465` | |
| `SMTP_USER` | `info@doctorguryanova.ru` | |
| `SMTP_PASS` | | Пароль приложения |
| `DOCTOR_EMAIL` | `info@doctorguryanova.ru` | |
| `SITE_URL` | `https://doctorguryanova.ru` | |

`TEST_MODE` в Production не задавать. `VERCEL_ENV=production` Vercel устанавливает автоматически.

После добавления — Redeploy последнего деплоя.

Проверка Яндекс.Вебмастер:
```bash
curl -s https://doctorguryanova.ru | grep -o '4d3ba462f450909b'
```
