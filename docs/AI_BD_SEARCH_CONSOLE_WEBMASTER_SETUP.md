# Подключение Яндекс Вебмастера и Google Search Console

Эта инструкция относится к AI Business Director для `doctorguryanova.ru`. Подключения строго read-only: они дают директору доступ только к поисковой статистике и сведениям об индексации.

## Яндекс Вебмастер

1. Откройте официальный кабинет регистрации приложения: https://oauth.yandex.ru/client/new
2. Создайте приложение. Тип платформы — «Веб-сервисы».
3. Укажите Redirect URI, который требует официальная инструкция API: `https://oauth.yandex.ru/verification_code`.
4. В правах доступа укажите `webmaster:hostinfo` и `webmaster:verify`.
5. Сохраните приложение и скопируйте ClientID.
6. Получите OAuth-токен по ссылке, подставив ClientID:
   `https://oauth.yandex.ru/authorize?response_type=token&client_id=ВАШ_CLIENT_ID`
7. Войдите именно в тот Яндекс-аккаунт, у которого подтверждены права на `doctorguryanova.ru`, и разрешите доступ.
8. Скопируйте OAuth-токен из результата авторизации. Не отправляйте его в чат и не вставляйте в GitHub.

Добавьте в Vercel → Project → Settings → Environment Variables (только Production):

- `YANDEX_WEBMASTER_TOKEN` — полученный OAuth-токен;
- `YANDEX_WEBMASTER_SITE_URL` — `https://doctorguryanova.ru/`.

Опционально можно задать `YANDEX_WEBMASTER_USER_ID` и `YANDEX_WEBMASTER_HOST_ID`, но приложение умеет определить их через API автоматически.

По официальной документации токен Яндекс OAuth для этого сценария действует 6 месяцев. При истечении срока его нужно получить повторно.

## Google Search Console

1. Откройте Google Cloud Console и выберите или создайте проект.
2. Включите **Google Search Console API**.
3. Настройте OAuth consent screen. Если приложение External находится в режиме Testing, добавьте Google-аккаунт владельца сайта в Test users.
4. Создайте OAuth Client ID. Для получения refresh token через OAuth Playground используйте redirect URI `https://developers.google.com/oauthplayground` в настройках OAuth-клиента.
5. Откройте OAuth Playground: https://developers.google.com/oauthplayground
6. В настройках (шестерёнка) включите **Use your own OAuth credentials** и укажите Client ID и Client Secret своего OAuth-клиента.
7. В Step 1 запросите только read-only scope:
   `https://www.googleapis.com/auth/webmasters.readonly`
8. Авторизуйте аккаунт Google, которому предоставлен доступ к свойству Search Console для `doctorguryanova.ru`.
9. Обменяйте authorization code на tokens и скопируйте именно **refresh_token**. Не отправляйте его в чат и не сохраняйте в репозитории.

Добавьте в Vercel → Project → Settings → Environment Variables (только Production):

- `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` — OAuth Client ID;
- `GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET` — OAuth Client Secret;
- `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN` — refresh token;
- `GOOGLE_SEARCH_CONSOLE_SITE_URL` — точный идентификатор свойства Search Console. Предпочтительно `sc-domain:doctorguryanova.ru`, если добавлено Domain property; иначе точный URL-prefix property, например `https://doctorguryanova.ru/`.

У Google-аккаунта должен быть доступ к выбранному свойству. Если приложение External оставлено в Testing, Google может ограничивать срок жизни refresh token; для постоянной фоновой работы нужно завершить настройку OAuth consent screen в соответствии с требованиями Google.

## Проверка после добавления переменных

После сохранения переменных сделайте Production redeploy. Затем в кабинете AI Business Director нажмите «Проверить ключи и API».

Ожидаемые результаты:

- «Яндекс Вебмастер — API отвечает»: токен принят, и в аккаунте найден подтверждённый сайт.
- «Google Search Console — API отвечает»: refresh token обновляет access token, а в списке доступных свойств найден сайт.

Если API отвечает, но сайт не найден, проверьте, что в соответствующем аккаунте подтверждены права на правильное свойство сайта. Проверка не меняет настройки сайтов и не выполняет никаких действий записи.

## Ограничения и безопасность

- Не присылайте OAuth-токены, Client Secret или refresh token в чат, письма, GitHub Issues или коммиты.
- Секреты добавляются только в Production Environment Variables Vercel.
- Не запрашиваем права на изменение сайта, sitemap или индексацию: только чтение.
- Проверка соединения не равна полной синхронизации данных. После успешной проверки нужно отдельно убедиться, что маркетинговые отчёты получают поисковые запросы, показы, клики и позиции.
