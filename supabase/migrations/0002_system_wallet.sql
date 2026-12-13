-- =====================================================================
-- Cardinal · миграция 0002 · этап 2
-- Системный бот с галочкой, идемпотентная отправка сообщений,
-- кошелёк (звёзды и crest), покупки звёзд через Telegram Stars,
-- уведомления о входе с нового устройства.
-- Запускать ПОСЛЕ 0001_init.sql.
--
-- Курс: 1 telegram-звезда = 2 звезды Cardinal (100 звёзд Cardinal = 50 TG).
--        1 crest = 1000 звёзд Cardinal. Crest существует только внутри
--        Cardinal и не выводится в реальные деньги.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Профили: флаги верификации и системного аккаунта.
-- Клиент не может их менять (у authenticated нет права update на эти колонки).
-- ---------------------------------------------------------------------
alter table public.profiles add column is_verified boolean not null default false;
alter table public.profiles add column is_system   boolean not null default false;

create or replace function public.sys_id()
returns uuid language sql immutable as $$
  select '00000000-0000-0000-0000-00000000c4d1'::uuid;
$$;

-- Зарезервированные юзернеймы: занять их при регистрации нельзя
create table public.reserved_usernames (username text primary key);
alter table public.reserved_usernames enable row level security;
revoke all on public.reserved_usernames from anon, authenticated;
insert into public.reserved_usernames (username) values
  ('cardinal'), ('cardinalbot'), ('admin'), ('administrator'), ('support'), ('system'),
  ('official'), ('moderator'), ('security'), ('wallet'), ('crest'), ('stars'),
  ('telegram'), ('notifications'), ('paysupport'), ('service'), ('staff'), ('team');

-- ---------------------------------------------------------------------
-- Сообщения: client_id для идемпотентной отправки (повтор не создаёт дубль)
-- ---------------------------------------------------------------------
alter table public.messages add column client_id uuid;
create unique index messages_sender_client_uidx on public.messages (sender_id, client_id);

-- ---------------------------------------------------------------------
-- Кошельки и журнал операций
-- ---------------------------------------------------------------------
create table public.wallets (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  stars      bigint not null default 0 check (stars >= 0),
  crest      numeric(20, 6) not null default 0 check (crest >= 0),
  updated_at timestamptz not null default now()
);

create table public.wallet_transactions (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  kind          text not null check (kind in (
                  'purchase', 'refund', 'exchange_stars_to_crest',
                  'exchange_crest_to_stars', 'admin_adjust')),
  currency      text not null check (currency in ('stars', 'crest')),
  amount        numeric(20, 6) not null,
  balance_after numeric(20, 6) not null,
  ref           text,
  created_at    timestamptz not null default now()
);
create index wallet_tx_user_idx on public.wallet_transactions (user_id, id desc);

-- Пакеты звёзд. Курс зашит в базу: звёзд Cardinal ровно в 2 раза больше, чем TG-звёзд.
create table public.star_packages (
  id       text primary key,
  stars    bigint not null check (stars > 0),
  tg_stars int not null check (tg_stars > 0),
  sort     int not null default 0,
  active   boolean not null default true,
  constraint star_rate check (stars = tg_stars * 2)
);
insert into public.star_packages (id, stars, tg_stars, sort) values
  ('s100', 100, 50, 1),
  ('s500', 500, 250, 2),
  ('s1000', 1000, 500, 3),
  ('s5000', 5000, 2500, 4);

-- Покупки звёзд
create table public.star_purchases (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users(id) on delete cascade,
  package_id         text not null references public.star_packages(id),
  stars              bigint not null,
  tg_stars           int not null,
  payload            text not null unique,
  status             text not null default 'pending' check (status in ('pending', 'paid', 'refunded')),
  telegram_charge_id text unique,
  created_at         timestamptz not null default now(),
  paid_at            timestamptz,
  refunded_at        timestamptz
);
create index star_purchases_user_idx on public.star_purchases (user_id, created_at desc);

-- Устройства (для уведомлений о новом входе)
create table public.login_devices (
  user_id    uuid not null references auth.users(id) on delete cascade,
  device_id  text not null,
  label      text not null,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  primary key (user_id, device_id)
);

-- ---------------------------------------------------------------------
-- RLS: клиенты только читают своё. Любые изменения денег — только через функции.
-- ---------------------------------------------------------------------
alter table public.wallets             enable row level security;
alter table public.wallet_transactions enable row level security;
alter table public.star_packages       enable row level security;
alter table public.star_purchases      enable row level security;
alter table public.login_devices       enable row level security;

create policy wallets_select_own on public.wallets
  for select to authenticated using (user_id = auth.uid());
create policy wallet_tx_select_own on public.wallet_transactions
  for select to authenticated using (user_id = auth.uid());
create policy star_packages_select on public.star_packages
  for select to authenticated using (active);
create policy star_purchases_select_own on public.star_purchases
  for select to authenticated using (user_id = auth.uid());
create policy login_devices_select_own on public.login_devices
  for select to authenticated using (user_id = auth.uid());

revoke all on public.wallets, public.wallet_transactions, public.star_packages,
              public.star_purchases, public.login_devices from anon;
revoke insert, update, delete on public.wallets, public.wallet_transactions, public.star_packages,
              public.star_purchases, public.login_devices from authenticated;

-- ---------------------------------------------------------------------
-- Системный бот
-- ---------------------------------------------------------------------

-- Отправить сообщение от имени бота Cardinal. Только для серверного кода.
create or replace function public.system_send(_user uuid, _text text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  _sys  uuid := public.sys_id();
  _chat uuid;
begin
  if _user is null or _user = _sys then return; end if;

  select c.id into _chat
  from public.chats c
  join public.chat_members a on a.chat_id = c.id and a.user_id = _sys
  join public.chat_members b on b.chat_id = c.id and b.user_id = _user
  where c.type = 'direct'
  limit 1;

  if _chat is null then
    insert into public.chats (type, created_by) values ('direct', _sys) returning id into _chat;
    -- у пользователя last_read_at = epoch, иначе первое сообщение бота (в той же
    -- транзакции) считалось бы уже прочитанным
    insert into public.chat_members (chat_id, user_id) values (_chat, _sys);
    insert into public.chat_members (chat_id, user_id, last_read_at) values (_chat, _user, 'epoch');
  end if;

  insert into public.messages (chat_id, sender_id, body) values (_chat, _sys, left(_text, 4096));
end;
$$;

-- В чат с ботом клиенты писать не могут
create or replace function public.chat_is_system(_chat uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.chat_members cm
    join public.profiles p on p.id = cm.user_id
    where cm.chat_id = _chat and p.is_system
  );
$$;

drop policy messages_insert_own on public.messages;
create policy messages_insert_own on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_chat_member(chat_id)
    and not public.chat_is_system(chat_id)
  );

-- Лимит отправки не касается самого бота
create or replace function public.messages_rate_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare _cnt int;
begin
  if new.sender_id = public.sys_id() then return new; end if;
  select count(*) into _cnt from public.messages
  where sender_id = new.sender_id and created_at > now() - interval '10 seconds';
  if _cnt >= 30 then
    raise exception 'rate_limit_exceeded' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Регистрация: профиль + кошелёк + приветствие от бота
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  _username text;
  _display  text;
begin
  _username := lower(coalesce(new.raw_user_meta_data->>'username', ''));
  if _username !~ '^[a-z][a-z0-9_]{4,31}$'
     or exists (select 1 from public.profiles where username = _username)
     or exists (select 1 from public.reserved_usernames where username = _username) then
    _username := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;
  _display := left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), _username), 64);

  insert into public.profiles (id, username, display_name) values (new.id, _username, _display);
  insert into public.wallets (user_id) values (new.id) on conflict do nothing;

  if new.id <> public.sys_id() then
    perform public.system_send(
      new.id,
      E'Добро пожаловать в Cardinal!\n\nЭто официальный бот Cardinal. Здесь вы получаете уведомления о безопасности аккаунта и о покупках.\n\nОтветить в этот чат нельзя.'
    );
  end if;
  return new;
end;
$$;

-- Проверка юзернейма учитывает зарезервированные
create or replace function public.username_available(_u text)
returns boolean
language sql stable security definer set search_path = public as $$
  select lower(_u) ~ '^[a-z][a-z0-9_]{4,31}$'
     and not exists (select 1 from public.profiles where username = lower(_u))
     and not exists (select 1 from public.reserved_usernames where username = lower(_u));
$$;

-- Сам системный аккаунт. Войти в него нельзя: нет пароля и заблокирован.
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, banned_until)
values (
  public.sys_id(), 'authenticated', 'authenticated', 'system@cardinal.invalid', '', now(),
  '{"username":"cardinal","display_name":"Cardinal"}'::jsonb, '2999-01-01'
)
on conflict (id) do nothing;

update public.profiles
set username = 'cardinal',
    display_name = 'Cardinal',
    bio = 'Официальные уведомления Cardinal',
    is_verified = true,
    is_system = true
where id = public.sys_id();

-- Для уже зарегистрированных пользователей: кошелёк и приветствие
insert into public.wallets (user_id)
select id from public.profiles on conflict do nothing;

do $$
declare _u uuid;
begin
  for _u in select id from public.profiles where id <> public.sys_id() loop
    perform public.system_send(
      _u,
      E'Добро пожаловать в Cardinal!\n\nЭто официальный бот Cardinal. Здесь вы получаете уведомления о безопасности аккаунта и о покупках.\n\nОтветить в этот чат нельзя.'
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Список чатов: теперь с галочкой
-- ---------------------------------------------------------------------
drop function public.my_chats();
create function public.my_chats()
returns table (
  chat_id           uuid,
  peer_id           uuid,
  peer_username     text,
  peer_display_name text,
  peer_avatar_url   text,
  peer_is_verified  boolean,
  peer_is_system    boolean,
  last_body         text,
  last_at           timestamptz,
  unread            bigint
)
language sql stable security definer set search_path = public as $$
  select
    c.id,
    p.id,
    p.username,
    p.display_name,
    p.avatar_url,
    p.is_verified,
    p.is_system,
    lm.body,
    coalesce(lm.created_at, c.created_at),
    (
      select count(*) from public.messages m
      where m.chat_id = c.id
        and m.sender_id <> me.user_id
        and m.deleted_at is null
        and m.created_at > me.last_read_at
    )
  from public.chat_members me
  join public.chats c on c.id = me.chat_id and c.type = 'direct'
  join public.chat_members other on other.chat_id = c.id and other.user_id <> me.user_id
  join public.profiles p on p.id = other.user_id
  left join lateral (
    select m.body, m.created_at from public.messages m
    where m.chat_id = c.id and m.deleted_at is null
    order by m.created_at desc limit 1
  ) lm on true
  where me.user_id = auth.uid()
  order by coalesce(lm.created_at, c.created_at) desc;
$$;
revoke execute on function public.my_chats() from public, anon;
grant execute on function public.my_chats() to authenticated;

-- ---------------------------------------------------------------------
-- Покупка звёзд
-- ---------------------------------------------------------------------

-- Шаг 1 (вызывает вошедший пользователь через Edge Function): создать заказ
create or replace function public.create_star_purchase(_package_id text)
returns table (payload text, stars bigint, tg_stars int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  _me  uuid := auth.uid();
  _pkg public.star_packages;
  _payload text;
begin
  if _me is null then raise exception 'not_authenticated'; end if;

  select * into _pkg from public.star_packages where id = _package_id and active;
  if not found then raise exception 'package_not_found'; end if;

  if (select count(*) from public.star_purchases
      where user_id = _me and status = 'pending' and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'too_many_pending';
  end if;

  _payload := 'sp_' || replace(gen_random_uuid()::text, '-', '');
  insert into public.star_purchases (user_id, package_id, stars, tg_stars, payload)
  values (_me, _pkg.id, _pkg.stars, _pkg.tg_stars, _payload);

  return query select _payload, _pkg.stars, _pkg.tg_stars;
end;
$$;

-- Шаг 2 (только сервер, pre_checkout_query): заказ существует, не оплачен, сумма верна
create or replace function public.check_star_purchase(_payload text, _currency text, _tg_stars int)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.star_purchases
    where payload = _payload and status = 'pending' and tg_stars = _tg_stars and _currency = 'XTR'
  );
$$;

-- Шаг 3 (только сервер, successful_payment): начислить звёзды ровно один раз
create or replace function public.fulfill_star_purchase(_payload text, _charge_id text, _currency text, _tg_stars int)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  _p   public.star_purchases;
  _bal bigint;
begin
  select * into _p from public.star_purchases where payload = _payload for update;
  if not found then raise exception 'purchase_not_found'; end if;
  if _p.status <> 'pending' then return false; end if;  -- повторная доставка: уже обработано
  if _currency <> 'XTR' or _tg_stars <> _p.tg_stars then raise exception 'payment_mismatch'; end if;
  if _charge_id is null or length(_charge_id) = 0 then raise exception 'missing_charge_id'; end if;

  update public.star_purchases
  set status = 'paid', telegram_charge_id = _charge_id, paid_at = now()
  where id = _p.id;

  insert into public.wallets (user_id) values (_p.user_id) on conflict do nothing;
  update public.wallets set stars = stars + _p.stars, updated_at = now()
  where user_id = _p.user_id returning stars into _bal;

  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
  values (_p.user_id, 'purchase', 'stars', _p.stars, _bal, _p.payload);

  perform public.system_send(
    _p.user_id,
    format(E'Покупка выполнена\n\nНачислено: %s звёзд\nОплачено: %s Telegram Stars\nБаланс: %s звёзд', _p.stars, _p.tg_stars, _bal)
  );
  return true;
end;
$$;

-- Возврат платежа в Telegram: списываем начисленные звёзды (сколько осталось на балансе)
create or replace function public.refund_star_purchase(_charge_id text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  _p        public.star_purchases;
  _w        public.wallets;
  _deduct   bigint;
begin
  select * into _p from public.star_purchases where telegram_charge_id = _charge_id for update;
  if not found or _p.status <> 'paid' then return false; end if;

  select * into _w from public.wallets where user_id = _p.user_id for update;
  _deduct := least(_w.stars, _p.stars);
  update public.wallets set stars = stars - _deduct, updated_at = now()
  where user_id = _p.user_id returning * into _w;

  update public.star_purchases set status = 'refunded', refunded_at = now() where id = _p.id;

  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
  values (_p.user_id, 'refund', 'stars', -_deduct, _w.stars,
          _p.payload || case when _deduct < _p.stars then ' shortfall:' || (_p.stars - _deduct) else '' end);

  perform public.system_send(
    _p.user_id,
    format(E'Возврат платежа\n\nСписано: %s звёзд\nБаланс: %s звёзд', _deduct, _w.stars)
  );
  return true;
end;
$$;

-- ---------------------------------------------------------------------
-- Обмен звёзд и crest: 1 crest = 1000 звёзд
-- ---------------------------------------------------------------------
create or replace function public.exchange_stars_to_crest(_stars bigint)
returns public.wallets
language plpgsql security definer set search_path = public as $$
declare
  _me    uuid := auth.uid();
  _w     public.wallets;
  _crest numeric(20, 6);
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _stars is null or _stars < 1 then raise exception 'invalid_amount'; end if;

  insert into public.wallets (user_id) values (_me) on conflict do nothing;
  select * into _w from public.wallets where user_id = _me for update;
  if _w.stars < _stars then raise exception 'insufficient_funds'; end if;

  _crest := _stars::numeric / 1000;
  update public.wallets
  set stars = stars - _stars, crest = crest + _crest, updated_at = now()
  where user_id = _me returning * into _w;

  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after) values
    (_me, 'exchange_stars_to_crest', 'stars', -_stars, _w.stars),
    (_me, 'exchange_stars_to_crest', 'crest', _crest, _w.crest);
  return _w;
end;
$$;

create or replace function public.exchange_crest_to_stars(_crest numeric)
returns public.wallets
language plpgsql security definer set search_path = public as $$
declare
  _me    uuid := auth.uid();
  _w     public.wallets;
  _stars numeric;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _crest is null or _crest <= 0 then raise exception 'invalid_amount'; end if;

  _stars := _crest * 1000;
  if _stars <> trunc(_stars) or _stars < 1 then raise exception 'invalid_amount'; end if;

  insert into public.wallets (user_id) values (_me) on conflict do nothing;
  select * into _w from public.wallets where user_id = _me for update;
  if _w.crest < _crest then raise exception 'insufficient_funds'; end if;

  update public.wallets
  set crest = crest - _crest, stars = stars + _stars::bigint, updated_at = now()
  where user_id = _me returning * into _w;

  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after) values
    (_me, 'exchange_crest_to_stars', 'crest', -_crest, _w.crest),
    (_me, 'exchange_crest_to_stars', 'stars', _stars, _w.stars);
  return _w;
end;
$$;

-- ---------------------------------------------------------------------
-- Вход с нового устройства: бот присылает уведомление
-- (первое устройство аккаунта уведомление не вызывает)
-- ---------------------------------------------------------------------
create or replace function public.register_login(_device_id text, _label text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  _me      uuid := auth.uid();
  _had_any boolean;
  _is_new  boolean;
  _lbl     text;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _device_id is null or char_length(_device_id) not between 8 and 64 then
    raise exception 'invalid_device';
  end if;
  _lbl := left(coalesce(nullif(trim(_label), ''), 'Неизвестное устройство'), 120);

  select exists (select 1 from public.login_devices where user_id = _me) into _had_any;

  insert into public.login_devices (user_id, device_id, label)
  values (_me, _device_id, _lbl)
  on conflict (user_id, device_id) do update set last_seen = now(), label = excluded.label
  returning (xmax = 0) into _is_new;

  if _is_new and _had_any then
    perform public.system_send(
      _me,
      format(E'Новый вход в аккаунт\n\nУстройство: %s\nВремя: %s (UTC)\n\nЕсли это были не вы, немедленно смените пароль.',
             _lbl, to_char(now() at time zone 'utc', 'DD.MM.YYYY HH24:MI'))
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Права на функции
-- ---------------------------------------------------------------------
-- Только серверный код (service_role): клиенты вызвать не могут
revoke execute on function public.system_send(uuid, text) from public, anon, authenticated;
revoke execute on function public.check_star_purchase(text, text, int) from public, anon, authenticated;
revoke execute on function public.fulfill_star_purchase(text, text, text, int) from public, anon, authenticated;
revoke execute on function public.refund_star_purchase(text) from public, anon, authenticated;
grant execute on function public.system_send(uuid, text) to service_role;
grant execute on function public.check_star_purchase(text, text, int) to service_role;
grant execute on function public.fulfill_star_purchase(text, text, text, int) to service_role;
grant execute on function public.refund_star_purchase(text) to service_role;

-- Вошедшие пользователи
revoke execute on function public.create_star_purchase(text) from public, anon;
revoke execute on function public.exchange_stars_to_crest(bigint) from public, anon;
revoke execute on function public.exchange_crest_to_stars(numeric) from public, anon;
revoke execute on function public.register_login(text, text) from public, anon;
revoke execute on function public.chat_is_system(uuid) from public, anon;
grant execute on function public.create_star_purchase(text) to authenticated;
grant execute on function public.exchange_stars_to_crest(bigint) to authenticated;
grant execute on function public.exchange_crest_to_stars(numeric) to authenticated;
grant execute on function public.register_login(text, text) to authenticated;
grant execute on function public.chat_is_system(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Realtime: статусы прочтения и баланс
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.chat_members;
alter publication supabase_realtime add table public.wallets;
