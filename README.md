# Cardinal

Мессенджер. Сейчас готово:

- регистрация по email с подтверждением кодом из письма, вход, профиль
- личные чаты в реальном времени, редактирование и удаление сообщений
- надёжная отправка: очередь в браузере, повтор при обрыве сети, без дублей; статусы «отправляется / отправлено / прочитано / ошибка»
- полоса статуса соединения, автодогрузка пропущенного после восстановления связи
- официальный бот @cardinal с галочкой: приветствие, чеки покупок, уведомления о входе с нового устройства (писать боту нельзя)
- кошелёк: звёзды и crest (1 crest = 1000 звёзд), обмен, история
- покупка звёзд через Telegram Stars (100 звёзд = 50 TG Stars)

Стек: React + TypeScript + Vite, Supabase (Postgres, Auth, Realtime, Edge Functions).

## 1. База данных

Supabase → SQL Editor. Выполни по очереди (каждый файл целиком, Run):

1. `supabase/migrations/0001_init.sql`
2. `supabase/migrations/0002_system_wallet.sql`
3. `supabase/migrations/0003_security_hardening.sql`

Третья миграция добавляет сериализацию создания direct-чата и атомарную проверку лимита сообщений при параллельных запросах.

Полная инструкция бесплатного запуска, публикации, обновления и отката находится в `DEPLOYMENT.md`.

## 2. Письма с кодом (Supabase Auth)

1. Authentication → Providers → Email: включи **Confirm email**.
2. Authentication → Emails → Templates → **Confirm signup**: замени ссылку на код. В тексте письма должно быть `{{ .Token }}`, например: `Ваш код Cardinal: {{ .Token }}`.
3. Встроенная почта Supabase шлёт очень мало писем в час. Для реальных пользователей подключи свой SMTP: Authentication → SMTP Settings. Бесплатные варианты: Brevo (300 писем в день) или Resend (100 в день, нужен свой домен).

## 3. Бот и оплата Telegram Stars

1. В Telegram открой @BotFather → `/newbot` → получи токен. Токен никому не показывай.
2. Придумай длинный случайный секрет для вебхука (латиница, цифры, `_`, `-`).
3. Установи [Supabase CLI](https://supabase.com/docs/guides/cli), затем:

```bash
supabase login
supabase link --project-ref ТВОЙ_PROJECT_REF
supabase secrets set TELEGRAM_BOT_TOKEN=токен TELEGRAM_WEBHOOK_SECRET=секрет APP_URL=https://имя.pages.dev
supabase functions deploy create-star-invoice
supabase functions deploy telegram-webhook --no-verify-jwt
```

4. Подключи вебхук (подставь токен, секрет и project-ref):

```bash
curl "https://api.telegram.org/botТОКЕН/setWebhook" \
  --data-urlencode "url=https://ТВОЙ_PROJECT_REF.supabase.co/functions/v1/telegram-webhook" \
  --data-urlencode "secret_token=СЕКРЕТ" \
  --data-urlencode 'allowed_updates=["message","pre_checkout_query"]'
```

5. Проверка: открой приложение → ★ → выбери пакет → оплати в Telegram → баланс и сообщение от бота появятся сами.
6. Перед запуском впиши адрес поддержки в `public/terms.html`. Telegram требует, чтобы бот отвечал на `/paysupport` и `/terms`, это уже сделано.

Важно: оплата проверена только на уровне базы и по документации Telegram. Живой платёж через твоего бота нужно один раз провести самому (50 TG Stars) до открытия для людей.

## 4. Запуск и публикация

```bash
cp .env.example .env     # вставь VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY
npm install
npm run dev
```

Публикация: GitHub → Cloudflare Pages (build `npm run build`, output `dist`, те же две переменные). Затем в Supabase → Authentication → URL Configuration укажи адрес сайта.

## 5. Первый админ

Зарегистрируйся, затем в SQL Editor:

```sql
insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'твой@email.com';
```

## Безопасность

- RLS на всех таблицах. Деньги меняются только серверными функциями, клиент не может писать в кошелёк, журнал, покупки и цены.
- Платёж зачисляется ровно один раз (повторная доставка от Telegram игнорируется), сумма и валюта сверяются.
- Вебхук закрыт секретным заголовком, `service_role` ключ живёт только на сервере.
- Галочку, роли и юзернейм клиент менять не может. Имена `cardinal`, `admin`, `support` и похожие зарезервированы.
- Лимит: 30 сообщений за 10 секунд.

## Ещё не сделано

Группы и каналы, файлы и голосовые, push-уведомления, подарки и маркетплейс, секретные чаты (E2E), звонки, админ-панель, APK. Двухфакторная защита админов тоже ещё впереди.
