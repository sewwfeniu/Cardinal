-- =====================================================================
-- Cardinal · миграция 0003 · этап 3
-- Роли и права (creator / admin / moderator), санкции (бан, мут, заморозка)
-- по серверному времени, жалобы, блокировки, журнал действий, поддержка,
-- верификация, юзернеймы (смена, коллекционные), присутствие, комиссия обмена.
-- Запускать ПОСЛЕ 0002_system_wallet.sql.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Роли: добавляем creator
-- ---------------------------------------------------------------------
alter table public.user_roles drop constraint user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role in ('creator', 'admin', 'moderator'));

-- Права, которые можно выдавать ролям admin и moderator.
-- Creator может всё всегда. Выдача валюты, управление ролями и правами — только creator.
create table public.role_permissions (
  role       text not null check (role in ('admin', 'moderator')),
  permission text not null check (permission in (
    'sanction_ban', 'sanction_mute', 'sanction_freeze', 'lift_sanction',
    'view_reports', 'resolve_reports', 'review_verification', 'set_verified',
    'view_users', 'manage_support', 'view_audit', 'manage_usernames'
  )),
  primary key (role, permission)
);
alter table public.role_permissions enable row level security;
revoke all on public.role_permissions from anon, authenticated;

insert into public.role_permissions (role, permission) values
  ('admin', 'sanction_ban'), ('admin', 'sanction_mute'), ('admin', 'sanction_freeze'),
  ('admin', 'lift_sanction'), ('admin', 'view_reports'), ('admin', 'resolve_reports'),
  ('admin', 'review_verification'), ('admin', 'set_verified'), ('admin', 'view_users'),
  ('admin', 'manage_support'), ('admin', 'view_audit'), ('admin', 'manage_usernames'),
  ('moderator', 'sanction_mute'), ('moderator', 'view_reports'), ('moderator', 'resolve_reports'),
  ('moderator', 'view_users'), ('moderator', 'manage_support');

create or replace function public.is_creator()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'creator');
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role in ('creator', 'admin'));
$$;

create or replace function public.has_perm(_perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_creator() or exists (
    select 1 from public.user_roles ur
    join public.role_permissions rp on rp.role = ur.role
    where ur.user_id = auth.uid() and rp.permission = _perm
  );
$$;

create or replace function public.staff_rank(_uid uuid)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(max(case role when 'creator' then 3 when 'admin' then 2 when 'moderator' then 1 end), 0)
  from public.user_roles where user_id = _uid;
$$;

-- ---------------------------------------------------------------------
-- Профили: онбординг, соглашение
-- ---------------------------------------------------------------------
alter table public.profiles add column onboarded boolean not null default false;
alter table public.profiles add column terms_accepted_at timestamptz;
update public.profiles set onboarded = true;  -- все, кто уже был, считаются прошедшими

alter table public.profiles drop constraint username_format;
alter table public.profiles add constraint username_format check (username ~ '^[a-z][a-z0-9_]{2,31}$');

-- last_seen_at теперь живёт в таблице presence, клиент не может менять его сам
revoke update on public.profiles from authenticated;
grant update (display_name, bio, avatar_url) on public.profiles to authenticated;

-- ---------------------------------------------------------------------
-- Журнал действий персонала
-- ---------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references auth.users(id) on delete set null,
  action      text not null,
  target_user uuid,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index audit_log_created_idx on public.audit_log (id desc);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;

create or replace function public.audit(_action text, _target uuid, _details jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, action, target_user, details)
  values (auth.uid(), _action, _target, coalesce(_details, '{}'::jsonb));
$$;
revoke execute on function public.audit(text, uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Санкции. Время считает ТОЛЬКО сервер (now()), часы телефона ни на что не влияют.
-- ---------------------------------------------------------------------
create table public.sanctions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('ban', 'mute', 'freeze')),
  reason     text not null check (char_length(reason) between 3 and 500),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,            -- null = бессрочно
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  revoke_note text
);
create index sanctions_user_idx on public.sanctions (user_id, kind);
alter table public.sanctions enable row level security;
create policy sanctions_select_own on public.sanctions
  for select to authenticated using (user_id = auth.uid());
revoke all on public.sanctions from anon;
revoke insert, update, delete on public.sanctions from authenticated;

create or replace function public.has_active_sanction(_uid uuid, _kind text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.sanctions
    where user_id = _uid and kind = _kind and revoked_at is null
      and (expires_at is null or expires_at > now())
  );
$$;
revoke execute on function public.has_active_sanction(uuid, text) from public, anon, authenticated;

-- Функции без аргументов — для политик RLS: пользователь может узнать только про себя
create or replace function public.me_not_banned()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.has_active_sanction(auth.uid(), 'ban');
$$;
create or replace function public.me_can_post()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and not public.has_active_sanction(auth.uid(), 'ban')
     and not public.has_active_sanction(auth.uid(), 'mute')
     and not public.has_active_sanction(auth.uid(), 'freeze');
$$;

-- Проверка для денежных операций и действий (внутренняя)
create or replace function public.assert_active(_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.has_active_sanction(_uid, 'ban') then raise exception 'account_banned'; end if;
  if public.has_active_sanction(_uid, 'freeze') then raise exception 'account_frozen'; end if;
end;
$$;
revoke execute on function public.assert_active(uuid) from public, anon, authenticated;

create or replace function public.fmt_duration(_seconds bigint)
returns text language sql immutable as $$
  select case
    when _seconds is null then 'бессрочно'
    when _seconds < 3600 then (_seconds / 60) || ' мин.'
    when _seconds < 86400 then (_seconds / 3600) || ' ч.'
    else (_seconds / 86400) || ' дн.'
  end;
$$;

-- Применить санкцию
create or replace function public.apply_sanction(_user uuid, _kind text, _reason text, _seconds bigint default null)
returns public.sanctions
language plpgsql security definer set search_path = public as $$
declare
  _me   uuid := auth.uid();
  _perm text;
  _row  public.sanctions;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  _perm := case _kind when 'ban' then 'sanction_ban' when 'mute' then 'sanction_mute'
                      when 'freeze' then 'sanction_freeze' else null end;
  if _perm is null then raise exception 'invalid_kind'; end if;
  if not public.has_perm(_perm) then raise exception 'forbidden'; end if;
  if _user is null or _user = _me then raise exception 'invalid_target'; end if;
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'user_not_found'; end if;
  if public.staff_rank(_user) >= public.staff_rank(_me) then raise exception 'target_protected'; end if;
  if _reason is null or char_length(trim(_reason)) < 3 then raise exception 'reason_required'; end if;
  if _seconds is not null and (_seconds < 60 or _seconds > 315360000) then raise exception 'invalid_duration'; end if;

  insert into public.sanctions (user_id, kind, reason, created_by, expires_at)
  values (_user, _kind, left(trim(_reason), 500), _me,
          case when _seconds is null then null else now() + make_interval(secs => _seconds) end)
  returning * into _row;

  perform public.audit('sanction_' || _kind, _user,
    jsonb_build_object('reason', _row.reason, 'seconds', _seconds, 'sanction_id', _row.id));

  perform public.system_send(_user, format(
    E'К вашему аккаунту применено ограничение\n\nТип: %s\nСрок: %s\nПричина: %s\n\nЕсли вы не согласны, напишите в поддержку.',
    case _kind when 'ban' then 'блокировка' when 'mute' then 'запрет писать' else 'заморозка' end,
    public.fmt_duration(_seconds), _row.reason));
  return _row;
end;
$$;

create or replace function public.lift_sanction(_id bigint, _note text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare _s public.sanctions;
begin
  if not public.has_perm('lift_sanction') then raise exception 'forbidden'; end if;
  select * into _s from public.sanctions where id = _id for update;
  if not found or _s.revoked_at is not null then raise exception 'not_found'; end if;
  if public.staff_rank(_s.user_id) >= public.staff_rank(auth.uid()) and _s.user_id <> auth.uid() then
    raise exception 'target_protected';
  end if;
  update public.sanctions set revoked_at = now(), revoked_by = auth.uid(), revoke_note = left(_note, 300)
  where id = _id;
  perform public.audit('lift_sanction', _s.user_id, jsonb_build_object('sanction_id', _id, 'kind', _s.kind, 'note', _note));
  perform public.system_send(_s.user_id, 'Ограничение на вашем аккаунте снято.');
end;
$$;

-- Состояние текущего пользователя: время сервера, санкции, роли и права.
-- Доступно и забаненному: по нему рисуется экран блокировки.
create or replace function public.my_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _perms jsonb;
  _roles jsonb;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  select coalesce(jsonb_agg(role), '[]'::jsonb) into _roles from public.user_roles where user_id = _me;
  if public.is_creator() then
    select coalesce(jsonb_agg(distinct p), '[]'::jsonb) into _perms from (
      select permission as p from public.role_permissions
      union select 'grant_currency' union select 'manage_roles' union select 'manage_permissions'
    ) x;
  else
    select coalesce(jsonb_agg(distinct rp.permission), '[]'::jsonb) into _perms
    from public.user_roles ur join public.role_permissions rp on rp.role = ur.role
    where ur.user_id = _me;
  end if;

  return jsonb_build_object(
    'server_time', now(),
    'roles', _roles,
    'permissions', _perms,
    'sanctions', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'reason', reason, 'expires_at', expires_at) order by id)
      from public.sanctions
      where user_id = _me and revoked_at is null and (expires_at is null or expires_at > now())
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Блокировки пользователей
-- ---------------------------------------------------------------------
create table public.blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.blocks enable row level security;
create policy blocks_select_own on public.blocks for select to authenticated using (blocker_id = auth.uid());
revoke all on public.blocks from anon;
revoke insert, update, delete on public.blocks from authenticated;

create or replace function public.block_user(_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if _uid is null or _uid = auth.uid() or not exists (select 1 from public.profiles where id = _uid and not is_system) then
    raise exception 'invalid_user';
  end if;
  insert into public.blocks (blocker_id, blocked_id) values (auth.uid(), _uid) on conflict do nothing;
end;
$$;

create or replace function public.unblock_user(_uid uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.blocks where blocker_id = auth.uid() and blocked_id = _uid;
$$;

create or replace function public.my_blocks()
returns setof public.profiles language sql stable security definer set search_path = public as $$
  select p.* from public.blocks b join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = auth.uid() order by b.created_at desc;
$$;

-- В личном чате писать нельзя, если кто-то из двоих заблокировал другого
create or replace function public.chat_blocked(_chat uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.chat_members a
    join public.chat_members b on b.chat_id = a.chat_id and b.user_id <> a.user_id
    join public.blocks bl on (bl.blocker_id = a.user_id and bl.blocked_id = b.user_id)
                          or (bl.blocker_id = b.user_id and bl.blocked_id = a.user_id)
    where a.chat_id = _chat and a.user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------
-- Политики сообщений с учётом санкций и блокировок
-- ---------------------------------------------------------------------
drop policy messages_select_member on public.messages;
create policy messages_select_member on public.messages
  for select to authenticated using (public.is_chat_member(chat_id) and public.me_not_banned());

drop policy messages_insert_own on public.messages;
create policy messages_insert_own on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_chat_member(chat_id)
    and not public.chat_is_system(chat_id)
    and public.me_can_post()
    and not public.chat_blocked(chat_id)
  );

drop policy messages_update_own on public.messages;
create policy messages_update_own on public.messages
  for update to authenticated
  using (sender_id = auth.uid() and public.me_not_banned())
  with check (sender_id = auth.uid() and public.me_can_post());

-- Мут/заморозка запрещают и правку; удалить своё сообщение можно всегда, пока нет бана.
-- (удаление — это update deleted_at, поэтому разрешаем его отдельно триггером ниже не нужно:
--  with check выше требует me_can_post, поэтому для удаления используем функцию)
create or replace function public.delete_own_message(_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.me_not_banned() then raise exception 'account_banned'; end if;
  update public.messages set deleted_at = now(), body = ''
  where id = _id and sender_id = auth.uid() and deleted_at is null;
end;
$$;

-- ---------------------------------------------------------------------
-- Личные чаты: учитываем блокировки и санкции
-- ---------------------------------------------------------------------
create or replace function public.start_direct_chat(_other uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _chat uuid;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _other is null or _other = _me then raise exception 'invalid_user'; end if;
  perform public.assert_active(_me);
  if not exists (select 1 from public.profiles where id = _other) then raise exception 'user_not_found'; end if;
  if exists (select 1 from public.blocks where blocker_id = _other and blocked_id = _me) then
    raise exception 'blocked_by_user';
  end if;

  select c.id into _chat
  from public.chats c
  join public.chat_members a on a.chat_id = c.id and a.user_id = _me
  join public.chat_members b on b.chat_id = c.id and b.user_id = _other
  where c.type = 'direct'
  limit 1;
  if _chat is not null then return _chat; end if;

  insert into public.chats (type, created_by) values ('direct', _me) returning id into _chat;
  insert into public.chat_members (chat_id, user_id, role) values (_chat, _me, 'member'), (_chat, _other, 'member');
  return _chat;
end;
$$;

-- Забаненный не видит свои чаты
create or replace function public.my_chats()
returns table (
  chat_id uuid, peer_id uuid, peer_username text, peer_display_name text, peer_avatar_url text,
  peer_is_verified boolean, peer_is_system boolean, last_body text, last_at timestamptz, unread bigint
)
language sql stable security definer set search_path = public as $$
  select c.id, p.id, p.username, p.display_name, p.avatar_url, p.is_verified, p.is_system,
         lm.body, coalesce(lm.created_at, c.created_at),
         (select count(*) from public.messages m
           where m.chat_id = c.id and m.sender_id <> me.user_id and m.deleted_at is null
             and m.created_at > me.last_read_at)
  from public.chat_members me
  join public.chats c on c.id = me.chat_id and c.type = 'direct'
  join public.chat_members other on other.chat_id = c.id and other.user_id <> me.user_id
  join public.profiles p on p.id = other.user_id
  left join lateral (
    select m.body, m.created_at from public.messages m
    where m.chat_id = c.id and m.deleted_at is null order by m.created_at desc limit 1
  ) lm on true
  where me.user_id = auth.uid() and public.me_not_banned()
  order by coalesce(lm.created_at, c.created_at) desc;
$$;

-- Поиск: без забаненных и без системного аккаунта
create or replace function public.search_users(_q text)
returns setof public.profiles
language sql stable security definer set search_path = public as $$
  select * from public.profiles p
  where p.id <> auth.uid()
    and not p.is_system
    and public.me_not_banned()
    and not public.has_active_sanction(p.id, 'ban')
    and char_length(trim(_q)) >= 2
    and (
      p.username ilike replace(replace(trim(ltrim(_q, '@')), '%', ''), '_', '\_') || '%'
      or p.display_name ilike '%' || replace(replace(trim(_q), '%', ''), '_', '\_') || '%'
    )
  order by p.username
  limit 20;
$$;

-- ---------------------------------------------------------------------
-- Присутствие (в сети / был(а) недавно). Время ставит сервер.
-- ---------------------------------------------------------------------
create table public.presence (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  visible      boolean not null default true
);
alter table public.presence enable row level security;
revoke all on public.presence from anon, authenticated;

create or replace function public.touch_presence()
returns void language sql security definer set search_path = public as $$
  insert into public.presence (user_id) values (auth.uid())
  on conflict (user_id) do update set last_seen_at = now();
$$;

create or replace function public.set_presence_visible(_visible boolean)
returns void language sql security definer set search_path = public as $$
  insert into public.presence (user_id, visible) values (auth.uid(), _visible)
  on conflict (user_id) do update set visible = excluded.visible;
$$;

create or replace function public.my_presence_visible()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select visible from public.presence where user_id = auth.uid()), true);
$$;

-- Если скрыто — возвращаем только «давно/недавно» без точного времени
create or replace function public.get_presence(_uid uuid)
returns table (visible boolean, online boolean, last_seen_at timestamptz)
language sql stable security definer set search_path = public as $$
  select
    coalesce(p.visible, true),
    case when coalesce(p.visible, true) then coalesce(p.last_seen_at > now() - interval '90 seconds', false) else null end,
    case when coalesce(p.visible, true) then p.last_seen_at else null end
  from (select 1) s
  left join public.presence p on p.user_id = _uid
  where auth.uid() is not null and public.me_not_banned();
$$;

-- ---------------------------------------------------------------------
-- Юзернеймы
-- ---------------------------------------------------------------------
create table public.collectible_usernames (
  username   text primary key check (username ~ '^[a-z][a-z0-9_]{2,31}$'),
  owner_id   uuid references auth.users(id) on delete set null,
  status     text not null default 'reserved' check (status in ('reserved', 'listed', 'owned')),
  price_stars bigint check (price_stars is null or price_stars > 0),
  created_at timestamptz not null default now()
);
alter table public.collectible_usernames enable row level security;
create policy collectible_select on public.collectible_usernames
  for select to authenticated using (true);
revoke all on public.collectible_usernames from anon;
revoke insert, update, delete on public.collectible_usernames from authenticated;

create table public.username_history (
  id          bigint generated always as identity primary key,
  username    text not null,
  user_id     uuid not null references auth.users(id) on delete cascade,
  released_at timestamptz not null default now()
);
create index username_history_name_idx on public.username_history (username);
create index username_history_user_idx on public.username_history (user_id, released_at desc);
alter table public.username_history enable row level security;
revoke all on public.username_history from anon, authenticated;

-- Стандарты юзернейма и доступность. Результат: ok / same / invalid / reserved /
-- collectible / too_short / taken / quarantine
create or replace function public.check_username(_u text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  _name text := lower(trim(both '@' from trim(coalesce(_u, ''))));
  _me   uuid := auth.uid();
  _col  public.collectible_usernames;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _name !~ '^[a-z][a-z0-9_]{2,31}$' or _name like '%\_\_%' or _name like '%\_' then return 'invalid'; end if;
  if exists (select 1 from public.profiles where id = _me and username = _name) then return 'same'; end if;
  if exists (select 1 from public.reserved_usernames where username = _name) then return 'reserved'; end if;

  select * into _col from public.collectible_usernames where username = _name;
  if found then
    if _col.owner_id = _me and _col.status = 'owned' then return 'ok'; end if;
    return 'collectible';
  end if;

  if char_length(_name) < 5 then return 'too_short'; end if;
  if _name ~ '^user_[0-9a-f]{10}$' then return 'reserved'; end if;
  if exists (select 1 from public.profiles where username = _name) then return 'taken'; end if;
  if exists (
    select 1 from public.username_history
    where username = _name and user_id <> _me and released_at > now() - interval '7 days'
  ) then return 'quarantine'; end if;
  return 'ok';
end;
$$;

create or replace function public.set_username(_u text)
returns text language plpgsql security definer set search_path = public as $$
declare
  _name text := lower(trim(both '@' from trim(coalesce(_u, ''))));
  _me   uuid := auth.uid();
  _res  text;
  _old  text;
  _done boolean;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  _res := public.check_username(_name);
  if _res = 'same' then return _name; end if;
  if _res <> 'ok' then raise exception '%', _res; end if;

  select username, onboarded into _old, _done from public.profiles where id = _me for update;
  if _done and (select count(*) from public.username_history
                where user_id = _me and released_at > now() - interval '24 hours') >= 3 then
    raise exception 'rate_limited';
  end if;

  begin
    update public.profiles set username = _name where id = _me;
  exception when unique_violation then
    raise exception 'taken';
  end;
  insert into public.username_history (username, user_id) values (_old, _me);
  return _name;
end;
$$;

create or replace function public.complete_onboarding(_display_name text)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _p  public.profiles;
  _d  text := left(trim(coalesce(_display_name, '')), 64);
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _d = '' then raise exception 'name_required'; end if;
  select * into _p from public.profiles where id = _me;
  if _p.username ~ '^user_[0-9a-f]{10}$' then raise exception 'username_required'; end if;
  update public.profiles
  set display_name = _d, onboarded = true, terms_accepted_at = coalesce(terms_accepted_at, now())
  where id = _me returning * into _p;
  return _p;
end;
$$;

-- Назначить коллекционный юзернейм (staff с правом manage_usernames)
create or replace function public.admin_assign_collectible(_username text, _owner uuid, _price bigint default null)
returns void language plpgsql security definer set search_path = public as $$
declare _name text := lower(trim(both '@' from trim(coalesce(_username, ''))));
begin
  if not public.has_perm('manage_usernames') then raise exception 'forbidden'; end if;
  if _name !~ '^[a-z][a-z0-9_]{2,31}$' then raise exception 'invalid'; end if;
  if _owner is not null and not exists (select 1 from public.profiles where id = _owner) then
    raise exception 'user_not_found';
  end if;
  if _owner is null then
    insert into public.collectible_usernames (username, status, price_stars)
    values (_name, case when _price is null then 'reserved' else 'listed' end, _price)
    on conflict (username) do update set owner_id = null,
      status = case when _price is null then 'reserved' else 'listed' end, price_stars = _price;
  else
    insert into public.collectible_usernames (username, owner_id, status)
    values (_name, _owner, 'owned')
    on conflict (username) do update set owner_id = _owner, status = 'owned', price_stars = null;
  end if;
  perform public.audit('assign_collectible', _owner, jsonb_build_object('username', _name, 'price', _price));
end;
$$;

-- Регистрация: временный юзернейм, настоящий человек выбирает на шаге онбординга
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _username text := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  _display  text;
begin
  _display := left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), 'Новый пользователь'), 64);
  insert into public.profiles (id, username, display_name) values (new.id, _username, _display);
  insert into public.wallets (user_id) values (new.id) on conflict do nothing;
  if new.id <> public.sys_id() then
    perform public.system_send(new.id,
      E'Добро пожаловать в Cardinal!\n\nЭто официальный бот Cardinal. Здесь вы получаете уведомления о безопасности аккаунта и о покупках.\n\nОтветить в этот чат нельзя.');
  end if;
  return new;
end;
$$;
drop function if exists public.username_available(text);

-- ---------------------------------------------------------------------
-- Жалобы
-- ---------------------------------------------------------------------
create table public.reports (
  id             bigint generated always as identity primary key,
  reporter_id    uuid not null references auth.users(id) on delete cascade,
  target_type    text not null check (target_type in ('user', 'message', 'post', 'comment', 'channel', 'group')),
  target_id      text not null,
  target_user    uuid references auth.users(id) on delete set null,
  reason         text not null check (reason in ('spam', 'scam', 'violence', 'porn', 'child_safety', 'illegal', 'harassment', 'impersonation', 'other')),
  details        text not null default '' check (char_length(details) <= 1000),
  snapshot       text not null default '',
  status         text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  handled_by     uuid references auth.users(id) on delete set null,
  handled_at     timestamptz,
  resolution_note text,
  created_at     timestamptz not null default now()
);
create index reports_status_idx on public.reports (status, created_at);
create unique index reports_dedupe_uidx on public.reports (reporter_id, target_type, target_id) where status = 'open';
alter table public.reports enable row level security;
create policy reports_select_own on public.reports for select to authenticated using (reporter_id = auth.uid());
revoke all on public.reports from anon;
revoke insert, update, delete on public.reports from authenticated;

create or replace function public.create_report(_type text, _target text, _reason text, _details text default '')
returns bigint language plpgsql security definer set search_path = public as $$
declare
  _me   uuid := auth.uid();
  _id   bigint;
  _user uuid;
  _snap text := '';
  _msg  public.messages;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if (select count(*) from public.reports where reporter_id = _me and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'rate_limited';
  end if;

  if _type = 'user' then
    begin _user := _target::uuid; exception when others then raise exception 'invalid_target'; end;
    if _user = _me or not exists (select 1 from public.profiles where id = _user and not is_system) then
      raise exception 'invalid_target';
    end if;
    select 'Профиль @' || username || ' · ' || display_name || ' · ' || bio into _snap from public.profiles where id = _user;
  elsif _type = 'message' then
    select * into _msg from public.messages where id = _target::bigint;
    if not found or not public.is_chat_member(_msg.chat_id) or _msg.sender_id = _me then raise exception 'invalid_target'; end if;
    if _msg.deleted_at is not null then raise exception 'invalid_target'; end if;
    _user := _msg.sender_id;
    _snap := _msg.body;  -- копия текста на момент жалобы: отправитель потом может удалить
  else
    raise exception 'invalid_target';
  end if;

  insert into public.reports (reporter_id, target_type, target_id, target_user, reason, details, snapshot)
  values (_me, _type, _target, _user, _reason, left(coalesce(_details, ''), 1000), left(_snap, 4096))
  on conflict (reporter_id, target_type, target_id) where status = 'open' do nothing
  returning id into _id;

  if _id is null then
    select id into _id from public.reports
    where reporter_id = _me and target_type = _type and target_id = _target and status = 'open';
  end if;
  return _id;
end;
$$;

create or replace function public.admin_list_reports(_status text default 'open')
returns table (
  id bigint, created_at timestamptz, reporter_username text, target_type text, target_id text,
  target_user uuid, target_username text, reason text, details text, snapshot text,
  status text, resolution_note text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('view_reports') then raise exception 'forbidden'; end if;
  return query
  select r.id, r.created_at, rp.username, r.target_type, r.target_id, r.target_user, tp.username,
         r.reason, r.details, r.snapshot, r.status, r.resolution_note
  from public.reports r
  join public.profiles rp on rp.id = r.reporter_id
  left join public.profiles tp on tp.id = r.target_user
  where r.status = _status
  order by case when _status = 'open' then r.created_at end asc, r.created_at desc
  limit 100;
end;
$$;

create or replace function public.admin_resolve_report(_id bigint, _status text, _note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare _r public.reports;
begin
  if not public.has_perm('resolve_reports') then raise exception 'forbidden'; end if;
  if _status not in ('resolved', 'dismissed') then raise exception 'invalid_status'; end if;
  select * into _r from public.reports where id = _id for update;
  if not found or _r.status <> 'open' then raise exception 'not_found'; end if;
  update public.reports set status = _status, handled_by = auth.uid(), handled_at = now(),
    resolution_note = left(_note, 500) where id = _id;
  perform public.audit('report_' || _status, _r.target_user, jsonb_build_object('report_id', _id, 'note', _note));
  perform public.system_send(_r.reporter_id, case _status
    when 'resolved' then 'Спасибо за жалобу. Мы её рассмотрели и приняли меры.'
    else 'Спасибо за жалобу. Мы её рассмотрели: нарушений не найдено.' end);
end;
$$;

-- ---------------------------------------------------------------------
-- Поддержка
-- ---------------------------------------------------------------------
create table public.support_tickets (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  subject    text not null check (char_length(subject) between 3 and 120),
  body       text not null check (char_length(body) between 3 and 2000),
  status     text not null default 'open' check (status in ('open', 'closed')),
  reply      text,
  handled_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  closed_at  timestamptz
);
alter table public.support_tickets enable row level security;
create policy tickets_select_own on public.support_tickets for select to authenticated using (user_id = auth.uid());
revoke all on public.support_tickets from anon;
revoke insert, update, delete on public.support_tickets from authenticated;

-- Работает и для забаненного: это его способ обжаловать
create or replace function public.create_support_ticket(_subject text, _body text)
returns bigint language plpgsql security definer set search_path = public as $$
declare _id bigint;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if (select count(*) from public.support_tickets where user_id = auth.uid() and created_at > now() - interval '24 hours') >= 5 then
    raise exception 'rate_limited';
  end if;
  insert into public.support_tickets (user_id, subject, body)
  values (auth.uid(), left(trim(_subject), 120), left(trim(_body), 2000)) returning id into _id;
  return _id;
end;
$$;

create or replace function public.admin_list_tickets(_status text default 'open')
returns table (id bigint, created_at timestamptz, username text, user_id uuid, subject text, body text, status text, reply text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manage_support') then raise exception 'forbidden'; end if;
  return query
  select t.id, t.created_at, p.username, t.user_id, t.subject, t.body, t.status, t.reply
  from public.support_tickets t join public.profiles p on p.id = t.user_id
  where t.status = _status order by t.created_at asc limit 100;
end;
$$;

create or replace function public.admin_close_ticket(_id bigint, _reply text)
returns void language plpgsql security definer set search_path = public as $$
declare _t public.support_tickets;
begin
  if not public.has_perm('manage_support') then raise exception 'forbidden'; end if;
  if _reply is null or char_length(trim(_reply)) < 2 then raise exception 'reply_required'; end if;
  select * into _t from public.support_tickets where id = _id for update;
  if not found or _t.status <> 'open' then raise exception 'not_found'; end if;
  update public.support_tickets set status = 'closed', reply = left(trim(_reply), 2000),
    handled_by = auth.uid(), closed_at = now() where id = _id;
  perform public.audit('ticket_closed', _t.user_id, jsonb_build_object('ticket_id', _id));
  perform public.system_send(_t.user_id, format(E'Ответ поддержки по обращению «%s»\n\n%s', _t.subject, trim(_reply)));
end;
$$;

-- ---------------------------------------------------------------------
-- Верификация (галочка)
-- ---------------------------------------------------------------------
create table public.verification_requests (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  target_type   text not null default 'user' check (target_type in ('user', 'channel', 'group')),
  target_id     uuid,
  note          text not null check (char_length(note) between 10 and 1500),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by    uuid references auth.users(id) on delete set null,
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz not null default now()
);
create unique index verification_one_pending_uidx on public.verification_requests (user_id, target_type) where status = 'pending';
alter table public.verification_requests enable row level security;
create policy verification_select_own on public.verification_requests for select to authenticated using (user_id = auth.uid());
revoke all on public.verification_requests from anon;
revoke insert, update, delete on public.verification_requests from authenticated;

create or replace function public.request_verification(_note text)
returns bigint language plpgsql security definer set search_path = public as $$
declare _id bigint;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if (select is_verified from public.profiles where id = auth.uid()) then raise exception 'already_verified'; end if;
  if exists (select 1 from public.verification_requests
             where user_id = auth.uid() and status = 'rejected' and decided_at > now() - interval '7 days') then
    raise exception 'cooldown';
  end if;
  begin
    insert into public.verification_requests (user_id, note) values (auth.uid(), left(trim(_note), 1500)) returning id into _id;
  exception when unique_violation then raise exception 'already_pending';
  end;
  return _id;
end;
$$;

create or replace function public.admin_list_verification(_status text default 'pending')
returns table (id bigint, created_at timestamptz, user_id uuid, username text, display_name text, note text, status text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('review_verification') then raise exception 'forbidden'; end if;
  return query
  select v.id, v.created_at, v.user_id, p.username, p.display_name, v.note, v.status
  from public.verification_requests v join public.profiles p on p.id = v.user_id
  where v.status = _status order by v.created_at asc limit 100;
end;
$$;

create or replace function public.admin_decide_verification(_id bigint, _approve boolean, _note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare _v public.verification_requests;
begin
  if not public.has_perm('review_verification') then raise exception 'forbidden'; end if;
  select * into _v from public.verification_requests where id = _id for update;
  if not found or _v.status <> 'pending' then raise exception 'not_found'; end if;
  update public.verification_requests
  set status = case when _approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), decision_note = left(_note, 500)
  where id = _id;
  if _approve and _v.target_type = 'user' then
    update public.profiles set is_verified = true where id = _v.user_id;
  end if;
  perform public.audit('verification_' || case when _approve then 'approved' else 'rejected' end,
                       _v.user_id, jsonb_build_object('request_id', _id, 'note', _note));
  perform public.system_send(_v.user_id, case when _approve
    then 'Ваш аккаунт подтверждён: рядом с именем появилась галочка.'
    else format(E'Заявка на верификацию отклонена.%s', coalesce(E'\nПричина: ' || nullif(trim(_note), ''), '')) end);
end;
$$;

create or replace function public.admin_set_verified(_user uuid, _value boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('set_verified') then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.profiles where id = _user and not is_system) then raise exception 'user_not_found'; end if;
  update public.profiles set is_verified = _value where id = _user;
  perform public.audit('set_verified', _user, jsonb_build_object('value', _value));
end;
$$;

-- ---------------------------------------------------------------------
-- Панель персонала: пользователи, выдача валюты, роли, права, журнал
-- ---------------------------------------------------------------------
create or replace function public.admin_search_users(_q text)
returns table (
  id uuid, username text, display_name text, created_at timestamptz, is_verified boolean,
  stars bigint, crest numeric, staff_role text, banned boolean, muted boolean, frozen boolean
)
language plpgsql stable security definer set search_path = public as $$
declare _term text := trim(coalesce(_q, ''));
begin
  if not public.has_perm('view_users') then raise exception 'forbidden'; end if;
  if char_length(_term) < 2 then return; end if;
  return query
  select p.id, p.username, p.display_name, p.created_at, p.is_verified,
         coalesce(w.stars, 0), coalesce(w.crest, 0),
         (select ur.role from public.user_roles ur where ur.user_id = p.id
          order by case ur.role when 'creator' then 3 when 'admin' then 2 else 1 end desc limit 1),
         public.has_active_sanction(p.id, 'ban'),
         public.has_active_sanction(p.id, 'mute'),
         public.has_active_sanction(p.id, 'freeze')
  from public.profiles p
  left join public.wallets w on w.user_id = p.id
  where not p.is_system
    and (p.id::text = _term
         or p.username ilike replace(replace(ltrim(_term, '@'), '%', ''), '_', '\_') || '%'
         or p.display_name ilike '%' || replace(replace(_term, '%', ''), '_', '\_') || '%')
  order by p.username limit 30;
end;
$$;

create or replace function public.admin_user_sanctions(_user uuid)
returns setof public.sanctions language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('view_users') then raise exception 'forbidden'; end if;
  return query select * from public.sanctions where user_id = _user order by id desc limit 50;
end;
$$;

-- Только creator: выдать или забрать валюту (любое количество)
create or replace function public.admin_grant_currency(_user uuid, _currency text, _amount numeric, _note text default null)
returns public.wallets language plpgsql security definer set search_path = public as $$
declare _w public.wallets;
begin
  if not public.is_creator() then raise exception 'forbidden'; end if;
  if _currency not in ('stars', 'crest') then raise exception 'invalid_currency'; end if;
  if _amount is null or _amount = 0 then raise exception 'invalid_amount'; end if;
  if _currency = 'stars' and _amount <> trunc(_amount) then raise exception 'invalid_amount'; end if;
  if abs(_amount) > 1000000000000 then raise exception 'invalid_amount'; end if;
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'user_not_found'; end if;

  insert into public.wallets (user_id) values (_user) on conflict do nothing;
  select * into _w from public.wallets where user_id = _user for update;
  if _currency = 'stars' then
    if _w.stars + _amount < 0 then raise exception 'insufficient_funds'; end if;
    update public.wallets set stars = stars + _amount::bigint, updated_at = now() where user_id = _user returning * into _w;
    insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
    values (_user, 'admin_adjust', 'stars', _amount, _w.stars, left(_note, 200));
  else
    if _w.crest + _amount < 0 then raise exception 'insufficient_funds'; end if;
    update public.wallets set crest = crest + _amount, updated_at = now() where user_id = _user returning * into _w;
    insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
    values (_user, 'admin_adjust', 'crest', _amount, _w.crest, left(_note, 200));
  end if;
  perform public.audit('grant_currency', _user, jsonb_build_object('currency', _currency, 'amount', _amount, 'note', _note));
  return _w;
end;
$$;

-- Только creator: назначить роль (null — снять staff-роль). Creator защищён.
create or replace function public.admin_set_staff_role(_user uuid, _role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_creator() then raise exception 'forbidden'; end if;
  if _role is not null and _role not in ('admin', 'moderator') then raise exception 'invalid_role'; end if;
  if _user is null or _user = auth.uid() then raise exception 'invalid_target'; end if;
  if public.staff_rank(_user) >= 3 then raise exception 'target_protected'; end if;
  if not exists (select 1 from public.profiles where id = _user and not is_system) then raise exception 'user_not_found'; end if;
  delete from public.user_roles where user_id = _user and role in ('admin', 'moderator');
  if _role is not null then insert into public.user_roles (user_id, role) values (_user, _role); end if;
  perform public.audit('set_staff_role', _user, jsonb_build_object('role', _role));
end;
$$;

-- Только creator: настроить права ролей
create or replace function public.admin_set_role_permission(_role text, _permission text, _allowed boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_creator() then raise exception 'forbidden'; end if;
  if _role not in ('admin', 'moderator') then raise exception 'invalid_role'; end if;
  if _allowed then
    insert into public.role_permissions (role, permission) values (_role, _permission) on conflict do nothing;
  else
    delete from public.role_permissions where role = _role and permission = _permission;
  end if;
  perform public.audit('set_role_permission', null, jsonb_build_object('role', _role, 'permission', _permission, 'allowed', _allowed));
end;
$$;

create or replace function public.admin_role_permissions()
returns table (role text, permission text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_creator() then raise exception 'forbidden'; end if;
  return query select rp.role, rp.permission from public.role_permissions rp order by 1, 2;
end;
$$;

create or replace function public.admin_list_audit(_limit int default 100)
returns table (id bigint, created_at timestamptz, actor_username text, action text, target_username text, details jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('view_audit') then raise exception 'forbidden'; end if;
  return query
  select a.id, a.created_at, ap.username, a.action, tp.username, a.details
  from public.audit_log a
  left join public.profiles ap on ap.id = a.actor_id
  left join public.profiles tp on tp.id = a.target_user
  order by a.id desc limit least(greatest(_limit, 1), 500);
end;
$$;

-- ---------------------------------------------------------------------
-- Обмен: комиссия на обратном обмене crest → звёзды (от 4% до 15%, зависит от суммы)
-- ---------------------------------------------------------------------
create table public.fee_tiers (
  min_crest   numeric(20, 6) primary key check (min_crest >= 0),
  fee_percent numeric(5, 2) not null check (fee_percent between 4 and 15)
);
alter table public.fee_tiers enable row level security;
create policy fee_tiers_select on public.fee_tiers for select to authenticated using (true);
revoke all on public.fee_tiers from anon;
revoke insert, update, delete on public.fee_tiers from authenticated;
insert into public.fee_tiers (min_crest, fee_percent) values (0, 4), (10, 8), (100, 12), (1000, 15);

create or replace function public.crest_to_stars_quote(_crest numeric)
returns table (gross bigint, fee_percent numeric, fee bigint, net bigint)
language plpgsql stable security definer set search_path = public as $$
declare _gross numeric; _pct numeric; _fee numeric;
begin
  if _crest is null or _crest <= 0 then raise exception 'invalid_amount'; end if;
  _gross := _crest * 1000;
  if _gross <> trunc(_gross) or _gross < 1 then raise exception 'invalid_amount'; end if;
  select ft.fee_percent into _pct from public.fee_tiers ft where ft.min_crest <= _crest order by ft.min_crest desc limit 1;
  _fee := ceil(_gross * _pct / 100);
  if _gross - _fee < 1 then raise exception 'invalid_amount'; end if;
  return query select _gross::bigint, _pct, _fee::bigint, (_gross - _fee)::bigint;
end;
$$;

create or replace function public.exchange_stars_to_crest(_stars bigint)
returns public.wallets language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _w public.wallets; _crest numeric(20, 6);
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if _stars is null or _stars < 1 then raise exception 'invalid_amount'; end if;
  insert into public.wallets (user_id) values (_me) on conflict do nothing;
  select * into _w from public.wallets where user_id = _me for update;
  if _w.stars < _stars then raise exception 'insufficient_funds'; end if;
  _crest := _stars::numeric / 1000;
  update public.wallets set stars = stars - _stars, crest = crest + _crest, updated_at = now()
  where user_id = _me returning * into _w;
  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after) values
    (_me, 'exchange_stars_to_crest', 'stars', -_stars, _w.stars),
    (_me, 'exchange_stars_to_crest', 'crest', _crest, _w.crest);
  return _w;
end;
$$;

create or replace function public.exchange_crest_to_stars(_crest numeric)
returns public.wallets language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _w public.wallets; _q record;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _q from public.crest_to_stars_quote(_crest);
  insert into public.wallets (user_id) values (_me) on conflict do nothing;
  select * into _w from public.wallets where user_id = _me for update;
  if _w.crest < _crest then raise exception 'insufficient_funds'; end if;
  update public.wallets set crest = crest - _crest, stars = stars + _q.net, updated_at = now()
  where user_id = _me returning * into _w;
  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after) values
    (_me, 'exchange_crest_to_stars', 'crest', -_crest, _w.crest);
  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref) values
    (_me, 'exchange_crest_to_stars', 'stars', _q.net, _w.stars,
     format('комиссия %s%% (%s зв.) из %s зв.', _q.fee_percent, _q.fee, _q.gross));
  return _w;
end;
$$;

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
  perform public.assert_active(_me);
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

-- ---------------------------------------------------------------------
-- Права на функции
-- ---------------------------------------------------------------------
do $$
declare _f text;
begin
  foreach _f in array array[
    'is_creator()', 'has_perm(text)', 'me_not_banned()', 'me_can_post()',
    'apply_sanction(uuid,text,text,bigint)', 'lift_sanction(bigint,text)', 'my_status()',
    'block_user(uuid)', 'unblock_user(uuid)', 'my_blocks()', 'chat_blocked(uuid)',
    'delete_own_message(bigint)', 'touch_presence()', 'set_presence_visible(boolean)',
    'my_presence_visible()', 'get_presence(uuid)', 'check_username(text)', 'set_username(text)',
    'complete_onboarding(text)', 'admin_assign_collectible(text,uuid,bigint)',
    'create_report(text,text,text,text)', 'admin_list_reports(text)', 'admin_resolve_report(bigint,text,text)',
    'create_support_ticket(text,text)', 'admin_list_tickets(text)', 'admin_close_ticket(bigint,text)',
    'request_verification(text)', 'admin_list_verification(text)', 'admin_decide_verification(bigint,boolean,text)',
    'admin_set_verified(uuid,boolean)', 'admin_search_users(text)', 'admin_user_sanctions(uuid)',
    'admin_grant_currency(uuid,text,numeric,text)', 'admin_set_staff_role(uuid,text)',
    'admin_set_role_permission(text,text,boolean)', 'admin_role_permissions()', 'admin_list_audit(int)',
    'crest_to_stars_quote(numeric)', 'exchange_stars_to_crest(bigint)', 'exchange_crest_to_stars(numeric)',
    'create_star_purchase(text)', 'start_direct_chat(uuid)', 'my_chats()', 'search_users(text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', _f);
    execute format('grant execute on function public.%s to authenticated', _f);
  end loop;
end $$;
revoke execute on function public.staff_rank(uuid) from public, anon, authenticated;
revoke execute on function public.fmt_duration(bigint) from public, anon, authenticated;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------
-- Realtime: бан и ограничения приходят мгновенно
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.sanctions;

-- ---------------------------------------------------------------------
-- ПЕРВЫЙ CREATOR (создатель). Выполнять ВРУЧНУЮ в SQL Editor после регистрации:
--
-- insert into public.user_roles (user_id, role)
-- select id, 'creator' from auth.users where email = 'твой@email.com';
-- ---------------------------------------------------------------------
