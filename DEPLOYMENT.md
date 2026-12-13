# Cardinal: бесплатный запуск веб-версии

Эта инструкция рассчитана на первый публичный MVP без обязательных расходов.

## Архитектура

- **Сайт:** Cloudflare Pages Free. Сайт получает бесплатный адрес вида `https://имя.pages.dev` и HTTPS.
- **База, авторизация, realtime и серверные функции:** Supabase Free.
- **Исходный код и история версий:** GitHub.
- **Почта подтверждения:** сначала встроенная почта Supabase для тестов; для публичного трафика нужен бесплатный SMTP-провайдер с его актуальными лимитами.
- **Платежи:** Telegram Stars — подключать только после отдельного живого теста.

Постоянный бесплатный собственный домен гарантировать нельзя. Не используйте сомнительные «free domain» зоны для основного бренда: они могут быть отозваны. Сначала выпускайте проект на `pages.dev`, а настоящий домен подключите позже.

## Шаг 1. Создать Supabase

1. Создайте аккаунт на [supabase.com](https://supabase.com/).
2. Создайте новый проект и сохраните пароль базы в менеджере паролей.
3. Откройте **SQL Editor**.
4. Выполните файлы целиком и строго по порядку:
   - `supabase/migrations/0001_init.sql`
   - `supabase/migrations/0002_system_wallet.sql`
   - `supabase/migrations/0003_security_hardening.sql`
5. В **Project Settings → API** скопируйте только:
   - Project URL;
   - anon public key.

Никогда не помещайте `service_role` key во frontend, `.env` для Vite или GitHub.

## Шаг 2. Настроить email

В Supabase откройте **Authentication → Providers → Email** и включите подтверждение email.

В шаблоне Confirm signup должен присутствовать код:

```text
{{ .Token }}
```

Для первых тестов можно использовать встроенную почту Supabase. Перед массовым запуском подключите внешний SMTP и проверьте лимиты отправки.

В **Authentication → URL Configuration** добавьте будущий адрес Cloudflare Pages в Site URL и Redirect URLs.

## Шаг 3. Локально проверить проект

```bash
cp .env.example .env
# впишите VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY
npm ci
npm run build
npm run dev
```

Минимальная проверка: зарегистрировать два аккаунта, подтвердить email, создать чат, отправить сообщения из двух браузеров, проверить редактирование, удаление, read receipts и восстановление после отключения сети.

## Шаг 4. Опубликовать бесплатно

1. Создайте **private** репозиторий GitHub, например `cardinal-messenger`.
2. Загрузите содержимое проекта, но не загружайте `.env`, `node_modules` и `dist`.
3. В Cloudflare откройте **Workers & Pages → Create application → Pages → Connect to Git**.
4. Выберите репозиторий.
5. Укажите:
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Node.js version: актуальная LTS, если Cloudflare предлагает настройку
6. В переменных окружения Cloudflare Pages добавьте:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
7. Нажмите Deploy.

После deploy сайт будет доступен на адресе `pages.dev`. Это уже публичный HTTPS-сайт, домен покупать не требуется.

## Шаг 5. Telegram-платежи

До подключения платежей заполните `public/terms.html` реальным адресом поддержки.

Затем создайте бота через BotFather и настройте Supabase Edge Functions:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase secrets set TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... APP_URL=https://YOUR_PROJECT.pages.dev
supabase functions deploy create-star-invoice
supabase functions deploy telegram-webhook --no-verify-jwt
```

Webhook:

```bash
curl "https://api.telegram.org/botTOKEN/setWebhook" \
  --data-urlencode "url=https://PROJECT_REF.supabase.co/functions/v1/telegram-webhook" \
  --data-urlencode "secret_token=WEBHOOK_SECRET" \
  --data-urlencode 'allowed_updates=["message","pre_checkout_query"]'
```

Проведите один реальный небольшой тест: создание счёта, pre-checkout, зачисление, повтор webhook и возврат. До успешного теста не рекламируйте оплату.

## Как исправлять ошибки после запуска

Не правьте файлы прямо в Cloudflare. Правильный цикл:

1. Скопируйте актуальный проект локально.
2. Создайте отдельную ветку:

```bash
git checkout -b fix/описание-проблемы
```

3. Исправьте код.
4. Запустите:

```bash
npm ci
npm run typecheck
npm run build
```

5. Проверьте ветку локально.
6. Сделайте commit и отправьте его в GitHub.
7. Cloudflare Pages автоматически соберёт новую версию из основной ветки.

Каждый commit должен делать одно понятное изменение. Не храните секреты в Git.

## Как обновлять базу

Новые изменения базы добавляйте отдельным файлом, например:

```text
supabase/migrations/0004_add_something.sql
```

Сначала применяйте миграцию в отдельном staging-проекте Supabase. После проверки применяйте тот же файл в production. Не редактируйте старые миграции после их применения.

## Как откатиться

Если новая версия сайта сломалась:

1. Откройте Cloudflare Pages → Deployments.
2. Выберите предыдущий успешный deployment.
3. Нажмите Rollback.

Если ошибка в базе, не откатывайте SQL вслепую. Создайте обратную миграцию отдельным файлом и сначала проверьте её на staging.

## Что нужно добавить после первого запуска

Приоритет после MVP:

1. staging Supabase и тестовые аккаунты;
2. автоматические тесты RLS и платежей;
3. мониторинг ошибок Edge Functions;
4. истечение зависших платежных заказов;
5. админ-панель и модерация;
6. push-уведомления;
7. файлы и изображения;
8. группы, каналы и пагинация истории;
9. управление сессиями и устройствами;
10. E2E-шифрование для отдельных секретных чатов.
