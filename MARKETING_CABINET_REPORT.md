# Маркетинговый кабинет — итоговый отчёт

Дата: 2026-12-13
Проект: `barefootakabosoi-cmd/doctorguryanova`
Ветка: `feat/marketing-cabinet`
Базовый HEAD: `6e7c15a docs: complete integration and marketing setup`

## 1. Результат

Создан рабочий внутренний кабинет `/admin/marketing` с серверными API, адаптивным интерфейсом, разделами SEO, контента, рекламы, конверсий и GEO. Реализованы реальные server-side clients Метрики и Директа, ограниченный SEO crawl, агрегаты Redis без вывода PII, редакционный план, ручная GEO-история, рекомендации, CSV, кэш и обработка недоступных источников.

Код находится в двух коммитах:

- `46ae4f4 feat(marketing): add analytics and GEO backend`
- `77d6de1 feat(marketing): add cabinet interface`

В `main` изменения не сливались. Push, Preview Deployment и Production Deployment не выполнялись.

## 2. Реализовано полностью

- Навигация: Обзор, SEO, Поисковые запросы, Страницы, Контент, Реклама, Обращения и конверсии, GEO, Интеграции, Настройки.
- Выбор периодов 7/30/90 дней, сравнение с предыдущим равным периодом, динамика, фильтры, таблицы, SVG-графики, состояния загрузки и ошибок.
- Метрики Метрики: визиты, посетители, просмотры, источники, поисковые фразы, страницы входа и цели.
- Точное сопоставление целей `phone_click` и `booking_submit`; неизвестные цели не угадываются.
- Отдельные модели событий Метрики и серверных Redis-записей.
- SEO crawl robots/sitemap/страниц: HTTP, title, description, H1, canonical, noindex, валидный JSON-LD, внутренние ссылки, сироты и связанные технические проблемы.
- Read-only Direct Reports client: form-encoded request, повторный POST для 201/202, общий deadline, Retry-In, TSV parser, стоимость/показы/клики/CTR/CPC.
- Контент из существующего `blog-data`, редакционный план и ссылки на существующие черновики без новой системы публикации.
- Рекомендации только из фактических SEO issues, подтверждённого снижения трафика и GEO-аудита; произвольные пороги удалены.
- GEO: ручные проверки упоминаний, история в Redis, размер выборки, доли только по выборке, аудит страниц и рекомендации по фактическим проблемам.
- In-memory TTL cache, in-flight deduplication, ручное обновление и CSV для основных разделов.
- Существующая admin Basic/Bearer авторизация, CSRF и Preview Guard сохранены.
- Обработка JSON/text/HTML ошибок API, включая понятный plain-text ответ Preview Guard.

## 3. Реализовано частично или недоступно

- Google Search Console и Яндекс Вебмастер не подключены: показы, клики, CTR, позиции и статус индексации из этих систем отсутствуют и не имитируются.
- Директ не предоставляет через текущий отчёт надёжные conversions/CPA: эти поля остаются `null`.
- В существующих booking/payment записях нет надёжных `createdAt`, поэтому периодные созданные записи и оплаты недоступны. Показываются только текущие Redis-агрегаты без фильтрации по периоду.
- Webhook хранит payment state до 90 дней, поэтому Redis-агрегат оплат не является статистикой «за всё время».
- `paid:* = true` означает создание платежа и не считается успехом. `completed`, `succeeded`, `paid` и `partial` после подтверждённого `payment.succeeded` считаются успешной оплатой.
- При достижении SCAN limit точные значения не показываются; источник получает состояние `partial`.
- UTM/referrer/landing page не связаны с бронированиями: сквозная атрибуция и CRM-воронка требуют отдельной серверной схемы.
- Контентные возможности ограничены подтверждённым снижением трафика. Темы по показам/CTR/позициям требуют GSC или Вебмастера.
- Автоматической статистики ChatGPT, Gemini, Perplexity, Google AI и Алисы нет. GEO работает через честные ручные/полуавтоматические наблюдения.
- Наличие env не называется успешным подключением: integrations показывает `Требует проверки`, пока фактический API-запрос не успешен.

## 4. Реальные источники и проверка доступа

| Источник | Реализация | Внешний доступ проверен |
|---|---|---|
| Яндекс Метрика | Реальный server-side Reporting/Management API client | Нет, запросы не выполнялись |
| Яндекс Директ | Реальный read-only Reports API client | Нет, запросы не выполнялись |
| Redis/Upstash | Реальные SCAN/MGET/GET/SET operations по назначению | Нет, внешние Redis не вызывались |
| Блог и черновики | Существующие `blog-data` и draft routes | Проверено локальным build/tests |
| SEO crawl | Реальные HTTP fetch с timeout и ограниченным набором страниц | Production crawl не запускался |
| GEO | Реальная ручная история и HTTP-аудит | AI-сервисы и Production crawl не вызывались |
| GSC / Вебмастер | Отсутствует connector | Недоступно |

Никакие Production credentials не извлекались и не выводились. Реальные платежи, бронирования, публикации, Telegram, SMTP и рекламные изменения не выполнялись.

## 5. Добавленные API routes

- `/api/marketing/overview`
- `/api/marketing/seo`
- `/api/marketing/content`
- `/api/marketing/ads`
- `/api/marketing/conversions`
- `/api/marketing/integrations`
- `/api/marketing/recommendations`
- `/api/marketing/editorial`
- `/api/marketing/export`
- `/api/marketing/refresh`
- `/api/marketing/geo`
- `/api/marketing/geo/checks`

Существующий `/api/marketing/wordstat` не переписывался и его прежние незакоммиченные изменения в коммиты не включались.

## 6. Интерфейс

Созданы 11 страниц/layout в `src/app/admin/marketing/` и 16 компонентов в `src/components/marketing/`:

- страницы overview, seo, queries, pages, content, ads, conversions, geo, integrations, settings;
- графики, таблицы, metric cards, источники, периоды, поиск, рекомендации, CSV, refresh и loading/error/empty states;
- общий `api-error.ts` и `useApi.ts` для предсказуемых клиентских ошибок.

## 7. Проверки

| Проверка | Результат |
|---|---|
| Полный suite рабочей копии | **656/656**, 38 файлов |
| Чистый `git archive HEAD` | **592/592**, 35 файлов; чужие незакоммиченные suites отсутствуют |
| `npx tsc --noEmit` | Успешно в рабочей копии и чистом архиве |
| `git diff --cached --check` | Успешно |
| `npm run build` в рабочей копии | Успешно, включая все разделы кабинета |
| Чистый `next build --no-lint` | Успешно, включая TypeScript и все routes |
| Чистый обычный `next build` | Остановлен пятью старыми ESLint-ошибками вне задачи |
| `npm run lint` | С кэшем — только старое warning `opengraph-image.tsx:89` |
| `npm run lint -- --no-cache` | Пять старых ошибок `no-html-link-for-pages` вне задачи |
| Client bundle secret scan | Чисто, включая чистый архив |
| Analytics PII scan | Только `phone_click` и `booking_submit`, без payload пациента |

Старые ESLint-ошибки не исправлялись как выходящие за scope:

- `src/app/admin/content/[draftId]/page.tsx:158`
- `src/app/payment/success/page.tsx:120`
- `src/components/FinalCTA.tsx:11`
- `src/components/Hero.tsx:20`
- `src/components/Navbar.tsx:60`

Эти файлы присутствовали на базовом `main` и не входят в diff кабинета.

## 8. Коммиты и список файлов

Кодовые коммиты:

1. `46ae4f4` — 47 backend/API/test/config файлов.
2. `77d6de1` — 27 UI файлов.

Всего в двух коммитах: **74 файла, 9155 insertions, 40 deletions**. Документация `docs/MARKETING_CABINET.md` и этот отчёт добавляются отдельным коммитом.

### Backend и общие модули

- `src/lib/direct.ts`
- `src/lib/metrika-client.ts`
- `src/lib/metrika.ts`
- `src/lib/preview-guard.ts` — только необходимый общий helper; остальные Preview-изменения не включены.
- `src/lib/marketing/ads.ts`
- `src/lib/marketing/cache.ts`
- `src/lib/marketing/content.ts`
- `src/lib/marketing/conversions.ts`
- `src/lib/marketing/export.ts`
- `src/lib/marketing/integrations.ts`
- `src/lib/marketing/metrika.ts`
- `src/lib/marketing/overview.ts`
- `src/lib/marketing/period.ts`
- `src/lib/marketing/recommendations.ts`
- `src/lib/marketing/seo.ts`
- `src/lib/marketing/types.ts`
- `src/lib/geo/control-queries.ts`
- `src/lib/geo/geo-audit.ts`
- `src/lib/geo/geo-data.ts`
- `src/lib/geo/recommendations.ts`

### API

- `src/app/api/marketing/ads/route.ts`
- `src/app/api/marketing/content/route.ts`
- `src/app/api/marketing/conversions/route.ts`
- `src/app/api/marketing/editorial/route.ts`
- `src/app/api/marketing/export/route.ts`
- `src/app/api/marketing/geo/checks/route.ts`
- `src/app/api/marketing/geo/route.ts`
- `src/app/api/marketing/integrations/route.ts`
- `src/app/api/marketing/overview/route.ts`
- `src/app/api/marketing/recommendations/route.ts`
- `src/app/api/marketing/refresh/route.ts`
- `src/app/api/marketing/seo/route.ts`

### UI

- `src/app/admin/marketing/layout.tsx`
- `src/app/admin/marketing/page.tsx`
- `src/app/admin/marketing/ads/page.tsx`
- `src/app/admin/marketing/content/page.tsx`
- `src/app/admin/marketing/conversions/page.tsx`
- `src/app/admin/marketing/geo/page.tsx`
- `src/app/admin/marketing/integrations/page.tsx`
- `src/app/admin/marketing/pages/page.tsx`
- `src/app/admin/marketing/queries/page.tsx`
- `src/app/admin/marketing/seo/page.tsx`
- `src/app/admin/marketing/settings/page.tsx`
- Все новые компоненты в `src/components/marketing/`.

### Тесты и конфигурация

- `tests/geo-data.test.ts`
- `tests/geo-recommendations.test.ts`
- `tests/geo-routes.test.ts`
- `tests/marketing-api-errors.test.ts`
- `tests/marketing-auth.test.ts`
- `tests/marketing-cache.test.ts`
- `tests/marketing-content.test.ts`
- `tests/marketing-conversions.test.ts`
- `tests/marketing-core.test.ts`
- `tests/marketing-direct.test.ts`
- `tests/marketing-export.test.ts`
- `tests/marketing-integrations.test.ts`
- `tests/marketing-metrika.test.ts`
- `tests/marketing-routes.test.ts`
- `vitest.config.mts`

Точный машинный список доступен командой `git diff --name-only 6e7c15a..HEAD` до документационного коммита или `git show --name-only --oneline <hash>` для каждого коммита.

## 9. Что требуется для Preview-тестирования

1. Не ослаблять Preview Guard автоматически. Сейчас overview/seo/recommendations/export/geo намеренно возвращают 503 в Preview, чтобы не запускать Production crawl и внешние вызовы из неподготовленного окружения.
2. Отдельно согласовать read-only Preview policy для маркетинговых GET routes, runtime origin и запрет Production crawl.
3. Использовать только отдельную Preview Redis DB и отдельные Preview admin credentials. Production Redis и Production admin secrets не подключать.
4. Не добавлять Production Метрику, Direct, Telegram, SMTP, YooKassa и GigaChat ради первого Preview. Разделы должны показывать `not configured`.
5. Для проверки реальных API сначала отдельно разрешить read-only вызовы и убедиться в безопасных scopes/лимитах. Mocks не заменяют такую проверку.
6. Перед любым deployment отдельно решить пять старых uncached ESLint-ошибок либо официально принять build policy; маскировать их кэшем нельзя.
7. После разрешения выполнить только согласованные негативные HTTP/browser проверки, без бронирований, платежей, Telegram и публикаций.

## 10. Что не выполнялось

- Production/Preview Deployment, push, merge в `main`.
- Изменения Vercel Environment Variables, Storage Connection, Upstash и Production Redis.
- Реальные запросы к Метрике, Директу, Production crawl и AI-сервисам.
- Платежи, бронирования, публикации, Telegram, SMTP и изменения рекламных кампаний.
- Коммиты чужих Preview Guard middleware, Telegram, booking/payment правок, старых отчётов и архивов.
