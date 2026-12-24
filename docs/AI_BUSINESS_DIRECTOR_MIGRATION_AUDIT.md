# AI Business Director — аудит пилота и план миграции

Дата: 2026-12-23  
Репозиторий: barefootakabosoi-cmd/doctorguryanova  
Проверенная база: main  
Незавершённая ветка подключений: feat/admin-oauth-integrations-2026-12-23

## 1. Краткий вывод

В пилоте уже есть полезные технические заготовки: маркетинговые источники и агрегированная аналитика, AI-чат и провайдеры моделей, allowlist read-only tools, внутренние задачи и Redis audit trail, мониторинг источников и SEO-аудит, approval-gated подготовка технического Draft PR, административные экраны и интеграционные статусы.

Но текущая реализация остаётся приложением одного сайта. Универсального multi-tenant ядра пока нет. Текущие task types, Redis keys, integration config и permission model нельзя считать готовыми для повторного использования на разных бизнесах.

## 2. Что уже есть в main

### AI Marketing Director
В src/lib/ai-agent:
- types.ts: типы задач, риски, инструменты и переходы состояний;
- tools.ts: allowlist маркетингового обзора, SEO-аудита, сводки конверсий и внутренних/технических предложений;
- executor.ts: исполнение зарегистрированных read-only инструментов и повторная проверка источников;
- storage.ts: Redis-хранилище задач и аудита;
- code-revision.ts и github-pr.ts: подготовка технических изменений в отдельной ветке и Draft PR;
- тесты типов, инструментов, выбора SEO-проблем и PR executor.

### Аналитика и источники
В src/lib/marketing:
- обзор, SEO, конверсии, Метрика, Search Console, Вебмастер, Direct reports, GEO, рекомендации и source health;
- признаки configured/requestSucceeded/dataReceived/fresh/complete/status;
- неполные данные стараются не выдавать за полный результат.

### Административный интерфейс
В src/app/admin/ai и src/app/admin/marketing:
- чат директора;
- задачи, аудит и CI для Draft PR;
- маркетинговый кабинет;
- интеграционные статусы.

### Ограничения текущей модели
Документация docs/AI_MARKETING.md описывает текущего директора как аналитического помощника. Текущие инструменты не предоставляют полноценное управление рекламными кампаниями, ставками и бюджетами, публикациями или операционными процессами.

## 3. Что не является универсальным ядром

- src/lib/marketing/* — доменная компетенция Marketing.
- Клиенты Метрики, Директа, Search Console и Вебмастера — провайдерские адаптеры.
- Next.js route handlers и middleware — транспорт/хостинг конкретного приложения.
- KV_REST_API_* и Redis key prefixes — детали текущего storage.
- GitHub Draft PR executor — специализированный технический исполнитель, не универсальный execution engine.
- Медицинские фильтры и запреты — политика Medical Domain Pack и tenant policy, но не универсальная логика всех бизнесов.

## 4. Ключевые архитектурные пробелы

1. Нет tenant_id в моделях и storage; текущие Redis keys глобальные для приложения.
2. Нет формальной модели Business Profile; контекст бизнеса частично находится в промптах и маркетинговых данных.
3. Нет универсальной экономики; CAC/ROAS намеренно не рассчитываются без надёжной атрибуции, общей модели маржи и затрат нет.
4. Нет Opportunity/Proposal model; техническое предложение не заменяет коммерческую стратегию с бюджетом, сроком, риском и прогнозом.
5. Нет полноценного Permission Engine; текущие ограничения — deny-by-default allowlists, а не tenant-scoped policies с ресурсами, бюджетами и сроком.
6. Нет универсального Execution Engine; текущий executor выполняет ограниченные read-only tools и GitHub Draft PR flow.
7. Нет общего Integration Capability Contract; сервисы интегрированы напрямую с кодом сайта.
8. Нет отдельной памяти решений и прогнозов; есть история задач и запусков, но не полный цикл прогноза и оценки результата.
9. Нет общего scheduler/worker runtime; cron и Next.js routes привязаны к текущему приложению.
10. Нет Owner Portfolio model для нескольких бизнесов одного владельца.

## 5. Незавершённая ветка подключений

Ветка feat/admin-oauth-integrations-2026-12-23 существует отдельно от main и содержит начатые изменения:
- encrypted credential vault;
- UI для подключения Метрики, Директа, Вебмастера и Google Search Console;
- Google OAuth callback;
- загрузка credentials из vault в текущие клиенты Метрики, Директа, Search Console и Вебмастера.

На момент аудита ветка не имеет открытого PR и не прошла подтверждённый CI. Её нельзя считать готовой к слиянию.

Обязательные проверки перед продолжением:
- подтвердить, что каждый mutating endpoint защищён middleware/admin auth и CSRF;
- проверить, что OAuth state связан с инициировавшей административной сессией, а не только является случайным одноразовым значением;
- проверить redirect URI, проверку state, повторное использование state и поведение при ошибках;
- проверить AES-GCM/HKDF key derivation, ротацию и обработку отсутствующего/изменённого ADMIN_API_SECRET;
- проверить Redis eval signature и атомарное потребление state;
- проверить фактическую валидацию токенов провайдерами, а не только сохранение credentials;
- проверить async migration всех callers после изменения getConfig/getDirectConfig;
- проверить кэширование и инвалидацию после save/disconnect;
- проверить, что токены не возвращаются UI и не попадают в логи;
- проверить callback на production origin без внесения production изменений.

Эта ветка не является фундаментом multi-tenant: текущий vault рассчитан на глобальные provider keys одного сайта. Для будущего ядра credentials должны быть scoped к tenant и integration instance. Не переносить текущую схему хранения как есть.

## 6. Разделение текущих компонентов и будущих модулей

| Текущая часть | Будущее место | Решение |
|---|---|---|
| AI chat/provider routing | AI Core / AI Gateway | Извлечь после отделения site context |
| ai-agent types/tools | Agent contracts | Перепроектировать под tenant и capabilities |
| task storage | Persistence adapter | Заменить глобальные Redis keys на tenant-scoped persistence |
| monitoring/source health | Business Analyst + scheduler | Сохранить логику, убрать доменную привязку |
| marketing analytics | Marketing Domain Pack | Оставить отраслевой компетенцией |
| Metrika/Direct/GSC/Webmaster | Integration adapters | Изолировать от core |
| GitHub Draft PR | Technical execution adapter | Оставить отдельным адаптером |
| admin dashboard | Owner Interface | Переработать под tenant/portfolio |
| medical filter | Medical Domain Pack + safety policy | Не делать глобальным ограничением для всех отраслей |

## 7. Порядок реализации

### Фаза A — архитектурное основание
- принять spec v1.0 как основной документ;
- описать bounded contexts и стабильные контракты;
- определить tenant/owner/membership;
- спроектировать PostgreSQL schema и tenant isolation;
- определить capability, permission, budget, approval, action и audit contracts.

### Фаза B — минимальное переносимое ядро
- Business Profile;
- tenant-aware persistence;
- AI Gateway;
- структурированные Opportunity и Proposal;
- базовая экономика и прогноз;
- Permission Engine с deny-by-default;
- execution lifecycle и audit.

### Фаза C — первый бизнес-пакет
- Marketing Domain Pack;
- текущие read-only источники как адаптеры;
- ограниченные технические действия;
- owner approval workflow;
- сравнение прогноза с фактом.

### Фаза D — дополнительные вертикали
- Restaurant;
- Events & Ticketing;
- E-commerce/Retail;
- Medical с отдельными ограничениями и приватностью.

### Фаза E — извлечение
- независимый репозиторий ai-business-director;
- перенос core и тестов;
- адаптер doctorguryanova;
- deployment/config onboarding;
- тесты multi-tenant isolation и permission boundaries.

## 8. Правила работы с пилотом

- Не менять main и Production напрямую в рамках архитектурного эксперимента.
- Новые изменения делать в отдельной ветке.
- Открывать Draft PR только после проверки доступных изменений.
- Не сливать PR и не запускать production deploy без отдельного согласования.
- Не включать генерацию медицинского контента.
- Не передавать медицинские/персональные данные в AI-контекст.
- Управление рекламой, бюджетами и внешними системами строить через отдельные tenant-scoped permissions, бюджетные лимиты, аудит и остановку.
- Не создавать повторно секреты и переменные Vercel; не менять существующие значения без необходимости и согласования.

## 9. Следующий инженерный результат

Следующий кодовый этап — не создание новых provider integrations и не массовый перенос файлов. Сначала подготовить:
1. ERD и SQL schema для tenant, membership, business profile, integration, permissions, budgets, approvals, opportunities, proposals, tasks, actions, executions, forecasts, results, audit и memory.
2. TypeScript contracts для Integration Capability, Permission Policy, Proposal, Action и Execution.
3. Тесты, доказывающие tenant isolation и запрет обхода полномочий.
4. ADR с выбором persistence/worker boundary.

Только после этого переносить конкретные инструменты и подключать новые платформы.
