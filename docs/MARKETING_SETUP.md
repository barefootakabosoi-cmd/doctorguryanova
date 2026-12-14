# Маркетинговые интеграции — doctorguryanova.ru

## Яндекс.Метрика

**Настройка доступа:**
1. В Яндекс.Метрике создайте счётчик для `https://doctorguryanova.ru` и скопируйте его числовой ID.
2. Создайте OAuth-приложение Яндекса с read-only доступом к статистике Метрики и получите токен.
3. В Vercel задайте все три переменные ниже; ID в браузерной и серверной переменных должен относиться к одному счётчику.
4. После деплоя примите cookies, проверьте загрузку `tag.js`, затем выполните тестовый клик по телефону и отправку формы. Факт появления данных и целей нужно подтвердить в интерфейсе Метрики.

**Env:**
- `NEXT_PUBLIC_YANDEX_METRIKA_ID` — ID счётчика (публичная, браузер)
- `YANDEX_METRIKA_TOKEN` — OAuth-токен API (серверная, для ИИ-агента)
- `YANDEX_METRIKA_COUNTER_ID` — числовой ID счётчика (серверная)

**Механизм согласия:**
- `src/lib/cookie-consent.ts` — `getCookieConsent()` читает `localStorage.cookieConsent`
- CookieBanner при нажатии «Принять» вызывает `setCookieConsent()`, которая пишет `true` и диспатчит событие `cookie-consent-accepted`
- YandexMetrika рендерит tag.js + noscript pixel только после `getCookieConsent()` либо по событию
- `phone_click` (делегированный click на `a[href^="tel:"]`) и `booking_submit` (в BookingForm) стреляют цели только при `cookieConsent=true`

## Яндекс.Вебмастер

1. Добавьте `https://doctorguryanova.ru` в Яндекс.Вебмастер и выберите подтверждение HTML-файлом или мета-тегом.
2. Существующий файл и код ниже уже подготовлены. Если Вебмастер выдаст другой код, нужно синхронно заменить имя файла, его содержимое и переменную.
3. После деплоя нажмите «Проверить» в Вебмастере и добавьте `https://doctorguryanova.ru/sitemap.xml` в разделе индексирования.

- Статический файл: `public/yandex_4d3ba462f450909b.html`
- `YANDEX_VERIFICATION_CODE=4d3ba462f450909b` добавлен в `metadata.verification.yandex`
- Sitemap: `/sitemap.xml` (Next.js generateSitemaps)

## Google Search Console

1. Добавьте ресурс по URL `https://doctorguryanova.ru` и выберите подтверждение HTML-тегом.
2. Скопируйте только значение атрибута `content` в `GOOGLE_VERIFICATION_CODE`, не весь `<meta>`-тег.
3. После деплоя завершите проверку владения и отправьте `https://doctorguryanova.ru/sitemap.xml` в разделе «Файлы Sitemap».

- `GOOGLE_VERIFICATION_CODE=` добавлен в `metadata.verification.google`
- Sitemap: `/sitemap.xml`

## Яндекс.Директ — Wordstat (read-only)

**Endpoint:** `POST /api/marketing/wordstat` (admin-protected)

**Назначение:** YES/NO прогноз наличия показов, НЕ частотность.
Официальный API: `hasSearchVolume` (v5), `https://api.direct.yandex.com/json/v501/keywordsresearch`.

**Требования:**
- Bearer-токен `YANDEX_DIRECT_TOKEN`
- Admin-аутентификация (Basic с CSRF Origin либо Bearer ADMIN_API_SECRET)
- Zod-валидация: 1–10 000 keywords (max 4096 символов), RegionIds — целые (0 = все регионы, минус-регионы допустимы, но не все минус и не 0 + минус)
- Rate limit 20 запросов / 60 сек (на рекламодателя, ключ `wordstat`)
- Cache 24h по SHA-256 от отсортированных keywords+regionIds
- Ответ: `{ results: WordstatItem[], cached: bool, kind: "presence_forecast" }`
- Никаких campaign/ad/bid/budget mutations

**Получение доступа:**
1. Используйте аккаунт Яндекс.Директа рекламодателя и OAuth-приложение с доступом к API Директа.
2. Сохраните токен только в серверной `YANDEX_DIRECT_TOKEN`; не используйте `NEXT_PUBLIC_`.
3. Проверьте read-only запрос ниже после деплоя. Наличие `YES`/`NO` не означает точное число запросов и не должно отображаться как частотность.

**Пример запроса:**
```bash
curl -X POST https://doctorguryanova.ru/api/marketing/wordstat \
  -H "Authorization: Bearer ${ADMIN_API_SECRET}" \
  -H "Content-Type: application/json" \
  -d '{"keywords":["мигрень лечение","мигрень препараты"],"regionIds":[0]}'
```

**Пример ответа:**
```json
{
  "results": [
    {
      "Keyword": "мигрень лечение",
      "RegionIds": [0],
      "AllDevices": "YES",
      "MobilePhones": "YES",
      "Tablets": "NO",
      "Desktops": "YES"
    }
  ],
  "cached": false,
  "kind": "presence_forecast"
}
```

## Security

| Env | Назначение |
|-----|-----------|
| `CRON_SECRET` | Bearer-подпись для `/api/cron/*`; fail-closed 503 при отсутствии |
| `ADMIN_API_SECRET` | Bearer-токен для admin API (без Origin — automation) |
| `TELEGRAM_WEBHOOK_SECRET` | Проверка входящих webhook-запросов от Telegram |
| `TELEGRAM_ALLOWED_USER_IDS` | Comma-separated allowlist для publish/reject/kwgen |
| `TELEGRAM_ALLOWED_CHAT_IDS` | Comma-separated allowlist для групп/каналов |
| `GIGACHAT_CA_CERT` | PEM доверенного CA для GigaChat (строгая TLS-проверка) |
| `TEST_MODE` | Локальный request-only сценарий без онлайн-оплаты; в Production не задаётся и запрещён для payment endpoints |

## CI

- `.github/workflows/ci.yml`: Node `22.12.0`, `npm ci` → `lint` → `test` → `tsc --noEmit` → `build`
- `npm audit --omit=dev`: 0 vulnerabilities
- Полный npm audit: 5 moderate (ESLint 8 chain, dev-only, DoS-характер, неэксплуатируемы в production)

## External accounts

- Яндекс.Метрика: ⚠️ не проверено
- Яндекс.Вебмастер: ⚠️ не проверено
- Google Search Console: ⚠️ не проверено
- Яндекс.Директ: ⚠️ не проверено
- Деплой / push: не выполнялся
