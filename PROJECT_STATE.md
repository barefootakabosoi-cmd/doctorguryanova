# PROJECT STATE — doctorguryanova.ru

## CHECKPOINT 5 — Marketing & Production Readiness

### Git
- Кодовый checkpoint: `03fd199` feat(marketing): add read-only Wordstat forecasts
- Working tree: чистое (кроме пользовательского task.txt)
- Push: не выполнялся

### Build
- `npm run build`: успешно
- `npx tsc --noEmit`: 0 errors
- `next lint`: OK (pre-existing warning `opengraph-image.tsx:89`)

### Tests
- 350 passed, 21 files
- `npm audit --omit=dev`: 0 vulnerabilities
- Полный npm audit: 5 moderate (ESLint 8 chain, dev-only)

### Security
- CSRF-защита state-changing методов на admin-маршрутах
- Cookie consent gate для Яндекс.Метрики (tag.js, goals)
- Middleware: Basic + Bearer аутентификация, CRON_SECRET fail-closed
- Booking: непредсказуемый bookingId (NM-+UUID), accessToken (SHA-256 в Redis)
- Payment webhook: идемпотентность, retry при сбоях, lock
- Index lock: SET NX для posts:index
- Rate limit: booking, payment create, wordstat
- Production dependencies: Next 15.5.29, Zod 4.6.7, Nodemailer 10.6.6

### Marketing integrations
- Яндекс.Метрика: `NEXT_PUBLIC_YANDEX_METRIKA_ID`, cookie consent gate
- Яндекс.Вебмастер: статический файл + `verification.yandex` metadata
- Google Search Console: `verification.google` metadata
- Яндекс.Директ Wordstat: `POST /api/marketing/wordstat` (read-only, admin)

### External accounts — НЕ ПРОВЕРЕНО
- Яндекс.Метрика: ⚠️
- Яндекс.Вебмастер: ⚠️
- Google Search Console: ⚠️
- Яндекс.Директ: ⚠️
- ЮKassa: реальный платёж и уведомления подтверждены владельцем; повторный платёж не выполнялся
- Деплой / push: не выполнялся

### Recent commits (reverse chronological)
```
03fd199 feat(marketing): add read-only Wordstat forecasts
936f866 feat(marketing): gate analytics and verify search consoles
e223e82 test(ci): enforce clean TypeScript checks
ca660ed fix(integrations): correct SMTP and cron safeguards
70373d5 fix(content): serialize post index updates
d28aefa fix(security): validate origin for admin mutations
4d1cafd fix(security): patch development dependency chain
534dd1f fix(security): patch production dependencies
f76e99e fix(integrations): harden booking payment flow
6520a3e fix(payments): retry partially delivered webhooks
42c12fa fix(security): protect booking and consultation access
1af0d06 fix(security): restrict Telegram and cron access
0e916e7 fix(security): harden draft publishing paths
521ee65 fix(security): enforce TLS verification for GigaChat
```

### Known limitations
1. Semantic evidence checker — не полноценный NLP; blacklist не ловит все переформулировки
2. Telegram validation — при FAIL сохраняется пустая строка, нет регенерации
3. Full npm audit: 5 moderate (ESLint 8 chain, dev-only, DoS)
4. External accounts не подтверждены, deploy/push не выполнялся
