-- =====================================================================
-- Cardinal · миграция 0001 · этап 1
-- Профили, роли, личные чаты, сообщения, RLS, лимиты, realtime.
-- Запуск: Supabase → SQL Editor → вставить весь файл → Run.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Профили
-- ---------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  username      text not null unique,
  display_name  text not null,
  bio           text not null default '',
  avatar_url    text,
  last_seen_at  timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  constraint username_format check (username ~ '^[a-z][a-z0-9_]{4,31}$'),
  constraint display_name_len check (char_length(display_name) between 1 and 64),
  constraint bio_len check (char_length(bio) <= 280)
);

-- ---------------------------------------------------------------------
-- Роли. Клиент НЕ может менять эту таблицу: нет ни одной политики
-- на insert/update/delete. Назначать роли можно только через SQL Editor.
-- ---------------------------------------------------------------------
create table public.user_roles (
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null check (role in ('admin', 'moderator')),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

create or replace function public.has_role(_role text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = _role
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role('admin');
$$;

-- ---------------------------------------------------------------------
-- Чаты
-- ---------------------------------------------------------------------
create table public.chats (
  id         uuid primary key default gen_random_uuid(),
  type       text not null check (type in ('direct', 'group', 'channel')),
  title      text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.chat_members (
  chat_id      uuid not null references public.chats(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         text not null default 'member' check (role in ('owner', 'admin', 'member')),
  joined_at    timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key (chat_id, user_id)
);
create index chat_members_user_idx on public.chat_members (user_id);

create or replace function public.is_chat_member(_chat_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.chat_members
    where chat_id = _chat_id and user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------
-- Сообщения
-- ---------------------------------------------------------------------
create table public.messages (
  id         bigint generated always as identity primary key,
  chat_id    uuid not null references public.chats(id) on delete cascade,
  sender_id  uuid not null references auth.users(id) on delete cascade,
  body       text not null,
  created_at timestamptz not null default now(),
  edited_at  timestamptz,
  deleted_at timestamptz,
  constraint body_len check (deleted_at is not null or char_length(body) between 1 and 4096)
);
create index messages_chat_created_idx on public.messages (chat_id, created_at desc);

-- ---------------------------------------------------------------------
-- Триггеры
-- ---------------------------------------------------------------------

-- Новый пользователь auth -> профиль
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  _username text;
  _display  text;
begin
  _username := lower(coalesce(new.raw_user_meta_data->>'username', ''));
  if _username !~ '^[a-z][a-z0-9_]{4,31}$' or exists (select 1 from public.profiles where username = _username) then
    _username := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;
  _display := left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), _username), 64);
  insert into public.profiles (id, username, display_name) values (new.id, _username, _display);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Защита неизменяемых полей профиля
create or replace function public.profiles_guard()
returns trigger language plpgsql as $$
begin
  new.id := old.id;
  new.created_at := old.created_at;
  return new;
end;
$$;
create trigger profiles_guard_trg before update on public.profiles
  for each row execute function public.profiles_guard();

-- Сообщения: менять можно только текст и пометку удаления, и только своё
create or replace function public.messages_guard()
returns trigger language plpgsql as $$
begin
  if new.chat_id <> old.chat_id or new.sender_id <> old.sender_id or new.created_at <> old.created_at then
    raise exception 'immutable message fields';
  end if;
  if old.deleted_at is not null then
    raise exception 'message_deleted';
  end if;
  if new.deleted_at is not null then
    new.body := '';  -- при удалении текст стирается безвозвратно
  elsif new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end;
$$;
create trigger messages_guard_trg before update on public.messages
  for each row execute function public.messages_guard();

-- Лимит отправки: не более 30 сообщений за 10 секунд на пользователя
create or replace function public.messages_rate_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare _cnt int;
begin
  select count(*) into _cnt from public.messages
  where sender_id = new.sender_id and created_at > now() - interval '10 seconds';
  if _cnt >= 30 then
    raise exception 'rate_limit_exceeded' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger messages_rate_limit_trg before insert on public.messages
  for each row execute function public.messages_rate_limit();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.profiles     enable row level security;
alter table public.user_roles   enable row level security;
alter table public.chats        enable row level security;
alter table public.chat_members enable row level security;
alter table public.messages     enable row level security;

-- profiles: видны всем вошедшим, менять можно только свой
create policy profiles_select on public.profiles
  for select to authenticated using (true);
create policy profiles_update_own on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- user_roles: видеть можно только свои роли. Записи — только через SQL Editor.
create policy user_roles_select_own on public.user_roles
  for select to authenticated using (user_id = auth.uid());

-- chats: видят только участники. Создание — только через функции ниже.
create policy chats_select_member on public.chats
  for select to authenticated using (public.is_chat_member(id));

-- chat_members: видят участники своего чата. Менять напрямую нельзя.
create policy chat_members_select on public.chat_members
  for select to authenticated using (public.is_chat_member(chat_id));

-- messages
create policy messages_select_member on public.messages
  for select to authenticated using (public.is_chat_member(chat_id));
create policy messages_insert_own on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.is_chat_member(chat_id));
create policy messages_update_own on public.messages
  for update to authenticated
  using (sender_id = auth.uid()) with check (sender_id = auth.uid());
-- delete не разрешён вообще: удаление мягкое (deleted_at)

-- Права на уровне таблиц: убираем лишнее у anon и authenticated
revoke all on public.profiles, public.user_roles, public.chats, public.chat_members, public.messages from anon;
revoke insert, delete on public.profiles from authenticated;
revoke insert, update, delete on public.user_roles from authenticated;
revoke insert, update, delete on public.chats from authenticated;
revoke insert, update, delete on public.chat_members from authenticated;
revoke delete on public.messages from authenticated;
-- обновлять в профиле можно только эти поля
revoke update on public.profiles from authenticated;
grant update (display_name, bio, avatar_url, last_seen_at) on public.profiles to authenticated;
-- в сообщениях — только текст и пометку удаления
revoke update on public.messages from authenticated;
grant update (body, deleted_at) on public.messages to authenticated;

-- ---------------------------------------------------------------------
-- Функции API
-- ---------------------------------------------------------------------

-- Открыть (или создать) личный чат с пользователем
create or replace function public.start_direct_chat(_other uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _chat uuid;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _other is null or _other = _me then raise exception 'invalid_user'; end if;
  if not exists (select 1 from public.profiles where id = _other) then
    raise exception 'user_not_found';
  end if;

  select c.id into _chat
  from public.chats c
  join public.chat_members a on a.chat_id = c.id and a.user_id = _me
  join public.chat_members b on b.chat_id = c.id and b.user_id = _other
  where c.type = 'direct'
  limit 1;

  if _chat is not null then return _chat; end if;

  insert into public.chats (type, created_by) values ('direct', _me) returning id into _chat;
  insert into public.chat_members (chat_id, user_id, role) values
    (_chat, _me, 'member'),
    (_chat, _other, 'member');
  return _chat;
end;
$$;

-- Список моих личных чатов с последним сообщением и числом непрочитанных
create or replace function public.my_chats()
returns table (
  chat_id           uuid,
  peer_id           uuid,
  peer_username     text,
  peer_display_name text,
  peer_avatar_url   text,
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

-- Отметить чат прочитанным
create or replace function public.mark_chat_read(_chat_id uuid)
returns void
language sql security definer set search_path = public as $$
  update public.chat_members
  set last_read_at = now()
  where chat_id = _chat_id and user_id = auth.uid();
$$;

-- Поиск людей по юзернейму или имени (не более 20, без себя)
create or replace function public.search_users(_q text)
returns setof public.profiles
language sql stable security definer set search_path = public as $$
  select * from public.profiles
  where id <> auth.uid()
    and char_length(trim(_q)) >= 2
    and (
      username ilike replace(replace(trim(ltrim(_q, '@')), '%', ''), '_', '\_') || '%'
      or display_name ilike '%' || replace(replace(trim(_q), '%', ''), '_', '\_') || '%'
    )
  order by username
  limit 20;
$$;

-- Доступ к функциям: только вошедшие пользователи
revoke execute on function public.start_direct_chat(uuid) from public, anon;
revoke execute on function public.my_chats() from public, anon;
revoke execute on function public.mark_chat_read(uuid) from public, anon;
revoke execute on function public.search_users(text) from public, anon;
revoke execute on function public.has_role(text) from public, anon;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.start_direct_chat(uuid) to authenticated;
grant execute on function public.my_chats() to authenticated;
grant execute on function public.mark_chat_read(uuid) to authenticated;
grant execute on function public.search_users(text) to authenticated;
grant execute on function public.has_role(text) to authenticated;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.messages;

-- Проверка свободного юзернейма (доступна и до входа, для экрана регистрации)
create or replace function public.username_available(_u text)
returns boolean
language sql stable security definer set search_path = public as $$
  select lower(_u) ~ '^[a-z][a-z0-9_]{4,31}$'
     and not exists (select 1 from public.profiles where username = lower(_u));
$$;
grant execute on function public.username_available(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Назначение админа (выполнять ВРУЧНУЮ в SQL Editor после регистрации).
-- Замени email на свой. Другого способа получить роль нет.
--
-- insert into public.user_roles (user_id, role)
-- select id, 'admin' from auth.users where email = 'твой@email.com';
-- ---------------------------------------------------------------------
