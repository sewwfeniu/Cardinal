-- =====================================================================
-- Cardinal, миграция 0005: группы и каналы
-- Группа: пишут все участники (кроме ограниченных админами).
-- Канал: пишут только владелец и админы канала. Список подписчиков виден только им.
-- Вход: по ссылке-приглашению (/c/КОД) или через поиск (если чат публичный).
-- Выполнять после 0004.
-- =====================================================================

alter table public.chats
  add column if not exists description text not null default '' check (char_length(description) <= 500),
  add column if not exists is_public   boolean not null default false,
  add column if not exists is_verified boolean not null default false,
  add column if not exists invite_code text unique;

alter table public.chat_members
  add column if not exists can_post boolean not null default true;

alter table public.chats drop constraint if exists chats_title_len;
alter table public.chats add constraint chats_title_len check (title is null or char_length(title) between 1 and 64);

-- Забаненные в чате не могут вернуться по ссылке
create table public.chat_bans (
  chat_id    uuid not null references public.chats(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  banned_by  uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (chat_id, user_id)
);
alter table public.chat_bans enable row level security;
revoke all on public.chat_bans from anon, authenticated;

create index if not exists chats_public_idx on public.chats (is_public) where is_public;

-- ---------------------------------------------------------------------
-- Помощники
-- ---------------------------------------------------------------------
create or replace function public.chat_kind(_chat uuid)
returns text language sql stable security definer set search_path = public as $$
  select type from public.chats where id = _chat;
$$;

create or replace function public.my_chat_role(_chat uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.chat_members where chat_id = _chat and user_id = auth.uid();
$$;

-- Может ли я писать в этот чат (с учётом типа чата и ограничений)
create or replace function public.can_post_in(_chat uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case c.type
             when 'direct'  then true
             when 'group'   then m.can_post
             when 'channel' then m.role in ('owner', 'admin')
           end
    from public.chats c
    join public.chat_members m on m.chat_id = c.id and m.user_id = auth.uid()
    where c.id = _chat
  ), false);
$$;

create or replace function public.chat_member_count(_chat uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select count(*) from public.chat_members where chat_id = _chat;
$$;

-- Блокировки между людьми касаются только личных чатов (в группах и каналах не мешают)
create or replace function public.chat_blocked(_chat uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.chats c
    join public.chat_members a on a.chat_id = c.id and a.user_id = auth.uid()
    join public.chat_members b on b.chat_id = c.id and b.user_id <> a.user_id
    join public.blocks bl on (bl.blocker_id = a.user_id and bl.blocked_id = b.user_id)
                          or (bl.blocker_id = b.user_id and bl.blocked_id = a.user_id)
    where c.id = _chat and c.type = 'direct'
  );
$$;

-- Список участников канала не раскрываем всем подписчикам
drop policy if exists chat_members_select on public.chat_members;
create policy chat_members_select on public.chat_members
  for select to authenticated
  using (
    user_id = auth.uid()
    or (public.chat_kind(chat_id) <> 'channel' and public.is_chat_member(chat_id))
  );

-- Политики сообщений: добавлена проверка прав в группах и каналах
drop policy if exists messages_insert_own on public.messages;
create policy messages_insert_own on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_chat_member(chat_id)
    and not public.chat_is_system(chat_id)
    and public.me_can_post()
    and public.can_post_in(chat_id)
    and not public.chat_blocked(chat_id)
  );

drop policy if exists messages_update_own on public.messages;
create policy messages_update_own on public.messages
  for update to authenticated
  using (sender_id = auth.uid() and public.me_not_banned())
  with check (sender_id = auth.uid() and public.me_can_post() and public.can_post_in(chat_id));

-- ---------------------------------------------------------------------
-- Создание
-- ---------------------------------------------------------------------
create or replace function public.create_chat(
  _kind text, _title text, _description text default '', _is_public boolean default false,
  _members uuid[] default '{}'
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  _me    uuid := auth.uid();
  _chat  uuid;
  _t     text := trim(coalesce(_title, ''));
  _u     uuid;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if not public.me_can_post() then raise exception 'account_restricted'; end if;
  if _kind not in ('group', 'channel') then raise exception 'invalid_kind'; end if;
  if char_length(_t) < 1 or char_length(_t) > 64 then raise exception 'invalid_title'; end if;
  if char_length(coalesce(_description, '')) > 500 then raise exception 'invalid_description'; end if;
  if (select count(*) from public.chats where created_by = _me and created_at > now() - interval '1 day' and type <> 'direct') >= 10 then
    raise exception 'rate_limited';
  end if;
  _members := coalesce(_members, '{}');
  if coalesce(array_length(_members, 1), 0) > 100 then raise exception 'too_many_members'; end if;

  insert into public.chats (type, title, description, is_public, created_by, invite_code)
  values (_kind, _t, coalesce(trim(_description), ''), coalesce(_is_public, false), _me,
          substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 24))
  returning id into _chat;

  insert into public.chat_members (chat_id, user_id, role) values (_chat, _me, 'owner');

  if _kind = 'group' then
    for _u in select distinct x from unnest(_members) x loop
      continue when _u = _me;
      continue when not exists (select 1 from public.profiles p where p.id = _u and not p.is_system);
      continue when public.has_active_sanction(_u, 'ban');
      continue when exists (select 1 from public.blocks b
                            where (b.blocker_id = _me and b.blocked_id = _u) or (b.blocker_id = _u and b.blocked_id = _me));
      insert into public.chat_members (chat_id, user_id, role, last_read_at)
      values (_chat, _u, 'member', 'epoch') on conflict do nothing;
    end loop;
  end if;
  return _chat;
end;
$$;

-- ---------------------------------------------------------------------
-- Вход и выход
-- ---------------------------------------------------------------------
create or replace function public.chat_preview(_code text)
returns table (
  chat_id uuid, kind text, title text, description text, member_count bigint, is_verified boolean,
  is_member boolean, banned boolean
)
language sql stable security definer set search_path = public as $$
  select c.id, c.type, c.title, c.description, public.chat_member_count(c.id), c.is_verified,
         exists (select 1 from public.chat_members m where m.chat_id = c.id and m.user_id = auth.uid()),
         exists (select 1 from public.chat_bans b where b.chat_id = c.id and b.user_id = auth.uid())
  from public.chats c
  where c.invite_code = _code and c.type <> 'direct' and auth.uid() is not null and public.me_not_banned();
$$;

create or replace function public._join_chat(_chat uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid();
begin
  perform public.assert_active(_me);
  if exists (select 1 from public.chat_bans where chat_id = _chat and user_id = _me) then raise exception 'chat_banned'; end if;
  if exists (select 1 from public.chat_members where chat_id = _chat and user_id = _me) then return _chat; end if;
  if public.chat_member_count(_chat) >= 10000 then raise exception 'chat_full'; end if;
  insert into public.chat_members (chat_id, user_id, role, last_read_at) values (_chat, _me, 'member', now());
  return _chat;
end;
$$;
revoke execute on function public._join_chat(uuid) from public, anon, authenticated;

create or replace function public.join_chat_by_code(_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _chat uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select id into _chat from public.chats where invite_code = _code and type <> 'direct';
  if _chat is null then raise exception 'chat_not_found'; end if;
  return public._join_chat(_chat);
end;
$$;

create or replace function public.join_public_chat(_chat uuid)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.chats where id = _chat and is_public and type <> 'direct') then
    raise exception 'chat_not_found';
  end if;
  return public._join_chat(_chat);
end;
$$;

create or replace function public.search_public_chats(_q text)
returns table (chat_id uuid, kind text, title text, description text, member_count bigint, is_verified boolean, is_member boolean)
language sql stable security definer set search_path = public as $$
  select c.id, c.type, c.title, c.description, public.chat_member_count(c.id), c.is_verified,
         exists (select 1 from public.chat_members m where m.chat_id = c.id and m.user_id = auth.uid())
  from public.chats c
  where auth.uid() is not null and public.me_not_banned()
    and c.is_public and c.type <> 'direct'
    and char_length(trim(coalesce(_q, ''))) >= 2
    and c.title ilike '%' || replace(replace(replace(trim(_q), '\', ''), '%', ''), '_', '\_') || '%'
  order by c.is_verified desc, public.chat_member_count(c.id) desc
  limit 20;
$$;

create or replace function public.leave_chat(_chat uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _role text;
begin
  select role into _role from public.chat_members where chat_id = _chat and user_id = _me;
  if _role is null then raise exception 'chat_not_found'; end if;
  if public.chat_kind(_chat) = 'direct' then raise exception 'invalid_kind'; end if;
  if _role = 'owner' then raise exception 'owner_cannot_leave'; end if;
  delete from public.chat_members where chat_id = _chat and user_id = _me;
end;
$$;

-- ---------------------------------------------------------------------
-- Управление (владелец и админы)
-- ---------------------------------------------------------------------
-- Внутренняя проверка: я админ или владелец чата (не личного)
create or replace function public._require_chat_admin(_chat uuid)
returns text language plpgsql security definer set search_path = public as $$
declare _role text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  select m.role into _role from public.chat_members m
  join public.chats c on c.id = m.chat_id and c.type <> 'direct'
  where m.chat_id = _chat and m.user_id = auth.uid();
  if _role is null or _role = 'member' then raise exception 'forbidden'; end if;
  return _role;
end;
$$;
revoke execute on function public._require_chat_admin(uuid) from public, anon, authenticated;

create or replace function public.chat_info(_chat uuid)
returns table (
  chat_id uuid, kind text, title text, description text, is_public boolean, is_verified boolean,
  member_count bigint, my_role text, can_post boolean, invite_code text, created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select c.id, c.type, c.title, c.description, c.is_public, c.is_verified, public.chat_member_count(c.id),
         m.role, public.can_post_in(c.id),
         case when m.role in ('owner', 'admin') then c.invite_code else null end,
         c.created_at
  from public.chats c
  join public.chat_members m on m.chat_id = c.id and m.user_id = auth.uid()
  where c.id = _chat and c.type <> 'direct' and public.me_not_banned();
$$;

create or replace function public.chat_update(_chat uuid, _title text, _description text, _is_public boolean)
returns void language plpgsql security definer set search_path = public as $$
declare _t text := trim(coalesce(_title, ''));
begin
  perform public._require_chat_admin(_chat);
  if char_length(_t) < 1 or char_length(_t) > 64 then raise exception 'invalid_title'; end if;
  if char_length(coalesce(_description, '')) > 500 then raise exception 'invalid_description'; end if;
  update public.chats set title = _t, description = trim(coalesce(_description, '')), is_public = coalesce(_is_public, false)
  where id = _chat;
end;
$$;

create or replace function public.chat_reset_invite(_chat uuid)
returns text language plpgsql security definer set search_path = public as $$
declare _code text := substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 24);
begin
  perform public._require_chat_admin(_chat);
  update public.chats set invite_code = _code where id = _chat;
  return _code;
end;
$$;

create or replace function public.chat_members_list(_chat uuid)
returns table (
  user_id uuid, username text, display_name text, avatar_url text, is_verified boolean,
  role text, can_post boolean, joined_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare _role text; _kind text;
begin
  select m.role, c.type into _role, _kind from public.chat_members m join public.chats c on c.id = m.chat_id
  where m.chat_id = _chat and m.user_id = auth.uid();
  if _role is null or _kind = 'direct' or not public.me_not_banned() then return; end if;
  -- в канале список подписчиков видят только владелец и админы; остальные видят только команду
  return query
  select m.user_id, p.username, p.display_name, p.avatar_url, p.is_verified, m.role, m.can_post, m.joined_at
  from public.chat_members m join public.profiles p on p.id = m.user_id
  where m.chat_id = _chat
    and (_kind = 'group' or _role in ('owner', 'admin') or m.role in ('owner', 'admin'))
  order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, p.display_name
  limit 500;
end;
$$;

-- Профили авторов сообщений (в том числе тех, кто уже вышел)
create or replace function public.chat_senders(_chat uuid)
returns table (id uuid, username text, display_name text, avatar_url text, is_verified boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.username, p.display_name, p.avatar_url, p.is_verified
  from public.profiles p
  where public.is_chat_member(_chat) and public.me_not_banned()
    and p.id in (select distinct sender_id from public.messages where chat_id = _chat order by sender_id limit 2000);
$$;

create or replace function public.chat_add_members(_chat uuid, _users uuid[])
returns int language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _u uuid; _n int := 0;
begin
  perform public._require_chat_admin(_chat);
  if public.chat_kind(_chat) <> 'group' then raise exception 'invalid_kind'; end if;
  if coalesce(array_length(_users, 1), 0) > 50 then raise exception 'too_many_members'; end if;
  for _u in select distinct x from unnest(coalesce(_users, '{}')) x loop
    continue when _u = _me;
    continue when not exists (select 1 from public.profiles p where p.id = _u and not p.is_system);
    continue when public.has_active_sanction(_u, 'ban');
    continue when exists (select 1 from public.chat_bans where chat_id = _chat and user_id = _u);
    continue when exists (select 1 from public.blocks b
                          where (b.blocker_id = _me and b.blocked_id = _u) or (b.blocker_id = _u and b.blocked_id = _me));
    continue when exists (select 1 from public.chat_members where chat_id = _chat and user_id = _u);
    if public.chat_member_count(_chat) >= 10000 then raise exception 'chat_full'; end if;
    insert into public.chat_members (chat_id, user_id, role, last_read_at) values (_chat, _u, 'member', 'epoch');
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;

create or replace function public.chat_remove_member(_chat uuid, _user uuid, _ban boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare _me text := public._require_chat_admin(_chat); _target text;
begin
  select role into _target from public.chat_members where chat_id = _chat and user_id = _user;
  if _target is null then raise exception 'user_not_found'; end if;
  if _user = auth.uid() then raise exception 'invalid_user'; end if;
  if _target = 'owner' then raise exception 'target_protected'; end if;
  if _target = 'admin' and _me <> 'owner' then raise exception 'target_protected'; end if;
  delete from public.chat_members where chat_id = _chat and user_id = _user;
  if _ban then
    insert into public.chat_bans (chat_id, user_id, banned_by) values (_chat, _user, auth.uid()) on conflict do nothing;
  end if;
end;
$$;

create or replace function public.chat_unban(_chat uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._require_chat_admin(_chat);
  delete from public.chat_bans where chat_id = _chat and user_id = _user;
end;
$$;

create or replace function public.chat_banned_list(_chat uuid)
returns table (user_id uuid, username text, display_name text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public._require_chat_admin(_chat);
  return query select b.user_id, p.username, p.display_name
  from public.chat_bans b join public.profiles p on p.id = b.user_id where b.chat_id = _chat order by b.created_at desc limit 200;
end;
$$;

-- Запретить/разрешить участнику писать в группе
create or replace function public.chat_set_can_post(_chat uuid, _user uuid, _value boolean)
returns void language plpgsql security definer set search_path = public as $$
declare _me text := public._require_chat_admin(_chat); _target text;
begin
  if public.chat_kind(_chat) <> 'group' then raise exception 'invalid_kind'; end if;
  select role into _target from public.chat_members where chat_id = _chat and user_id = _user;
  if _target is null then raise exception 'user_not_found'; end if;
  if _target = 'owner' or (_target = 'admin' and _me <> 'owner') then raise exception 'target_protected'; end if;
  update public.chat_members set can_post = coalesce(_value, true) where chat_id = _chat and user_id = _user;
end;
$$;

-- Назначить/снять админа: только владелец
create or replace function public.chat_set_role(_chat uuid, _user uuid, _role text)
returns void language plpgsql security definer set search_path = public as $$
declare _me text := public._require_chat_admin(_chat); _target text;
begin
  if _me <> 'owner' then raise exception 'forbidden'; end if;
  if _role not in ('admin', 'member') then raise exception 'invalid_role'; end if;
  select role into _target from public.chat_members where chat_id = _chat and user_id = _user;
  if _target is null then raise exception 'user_not_found'; end if;
  if _target = 'owner' then raise exception 'target_protected'; end if;
  update public.chat_members set role = _role, can_post = true where chat_id = _chat and user_id = _user;
end;
$$;

create or replace function public.chat_transfer_owner(_chat uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _me text := public._require_chat_admin(_chat);
begin
  if _me <> 'owner' then raise exception 'forbidden'; end if;
  if _user = auth.uid() or not exists (select 1 from public.chat_members where chat_id = _chat and user_id = _user) then
    raise exception 'invalid_user';
  end if;
  update public.chat_members set role = 'owner', can_post = true where chat_id = _chat and user_id = _user;
  update public.chat_members set role = 'admin' where chat_id = _chat and user_id = auth.uid();
end;
$$;

create or replace function public.chat_delete(_chat uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public._require_chat_admin(_chat) <> 'owner' then raise exception 'forbidden'; end if;
  delete from public.chats where id = _chat;
end;
$$;

-- Админ чата удаляет чужое сообщение; своё удаляет любой автор
create or replace function public.delete_chat_message(_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare _m public.messages; _mine text; _theirs text;
begin
  if not public.me_not_banned() then raise exception 'account_banned'; end if;
  select * into _m from public.messages where id = _id and deleted_at is null;
  if not found then raise exception 'message_not_found'; end if;
  if _m.sender_id = auth.uid() then
    update public.messages set deleted_at = now(), body = '' where id = _id;
    return;
  end if;
  if public.chat_kind(_m.chat_id) = 'direct' then raise exception 'forbidden'; end if;
  select role into _mine from public.chat_members where chat_id = _m.chat_id and user_id = auth.uid();
  select role into _theirs from public.chat_members where chat_id = _m.chat_id and user_id = _m.sender_id;
  if _mine is null or _mine = 'member' then raise exception 'forbidden'; end if;
  if _theirs = 'owner' or (_theirs = 'admin' and _mine <> 'owner') then raise exception 'target_protected'; end if;
  update public.messages set deleted_at = now(), body = '' where id = _id;
end;
$$;

-- Галочка у чата или канала (персонал с правом set_verified)
create or replace function public.admin_set_chat_verified(_chat uuid, _value boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('set_verified') then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.chats where id = _chat and type <> 'direct') then raise exception 'chat_not_found'; end if;
  update public.chats set is_verified = coalesce(_value, false) where id = _chat;
  perform public.audit('set_chat_verified', null, jsonb_build_object('chat', _chat, 'value', _value));
end;
$$;

-- Найти чат по ссылке-приглашению для персонала
create or replace function public.admin_find_chat(_code text)
returns table (chat_id uuid, kind text, title text, is_verified boolean, member_count bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('set_verified') then raise exception 'forbidden'; end if;
  return query select c.id, c.type, c.title, c.is_verified, public.chat_member_count(c.id)
  from public.chats c where c.type <> 'direct' and (c.invite_code = trim(_code) or c.title ilike '%' || replace(replace(trim(_code), '%', ''), '_', '\_') || '%')
  limit 10;
end;
$$;

-- ---------------------------------------------------------------------
-- Список чатов: личные, группы и каналы вместе
-- ---------------------------------------------------------------------
drop function if exists public.my_chats();
create function public.my_chats()
returns table (
  chat_id uuid, kind text, peer_id uuid, peer_username text, peer_display_name text, peer_avatar_url text,
  peer_is_verified boolean, peer_is_system boolean, last_body text, last_sender text, last_at timestamptz,
  unread bigint, my_role text, can_post boolean, member_count bigint
)
language sql stable security definer set search_path = public as $$
  select c.id, c.type, p.id,
         coalesce(p.username, ''), coalesce(p.display_name, c.title), p.avatar_url,
         coalesce(p.is_verified, c.is_verified), coalesce(p.is_system, false),
         lm.body, lm.sender_name, coalesce(lm.created_at, c.created_at),
         (select count(*) from public.messages m
           where m.chat_id = c.id and m.sender_id <> me.user_id and m.deleted_at is null
             and m.created_at > me.last_read_at),
         me.role, public.can_post_in(c.id),
         case when c.type = 'direct' then 2 else public.chat_member_count(c.id) end
  from public.chat_members me
  join public.chats c on c.id = me.chat_id
  left join public.chat_members other on c.type = 'direct' and other.chat_id = c.id and other.user_id <> me.user_id
  left join public.profiles p on p.id = other.user_id
  left join lateral (
    select m.body, m.created_at, sp.display_name as sender_name
    from public.messages m join public.profiles sp on sp.id = m.sender_id
    where m.chat_id = c.id and m.deleted_at is null order by m.created_at desc limit 1
  ) lm on true
  where me.user_id = auth.uid() and public.me_not_banned()
  order by coalesce(lm.created_at, c.created_at) desc;
$$;

-- Realtime: чтобы список чатов обновлялся, когда добавили в группу или поменяли название
do $$ begin
  begin alter publication supabase_realtime add table public.chat_members; exception when others then null; end;
  begin alter publication supabase_realtime add table public.chats; exception when others then null; end;
end $$;

-- ---------------------------------------------------------------------
-- Права на функции
-- ---------------------------------------------------------------------
do $$
declare _f text;
begin
  foreach _f in array array[
    'chat_kind(uuid)', 'my_chat_role(uuid)', 'can_post_in(uuid)', 'chat_member_count(uuid)', 'chat_blocked(uuid)',
    'create_chat(text,text,text,boolean,uuid[])', 'chat_preview(text)', 'join_chat_by_code(text)',
    'join_public_chat(uuid)', 'search_public_chats(text)', 'leave_chat(uuid)', 'chat_info(uuid)',
    'chat_update(uuid,text,text,boolean)', 'chat_reset_invite(uuid)', 'chat_members_list(uuid)', 'chat_senders(uuid)',
    'chat_add_members(uuid,uuid[])', 'chat_remove_member(uuid,uuid,boolean)', 'chat_unban(uuid,uuid)',
    'chat_banned_list(uuid)', 'chat_set_can_post(uuid,uuid,boolean)', 'chat_set_role(uuid,uuid,text)',
    'chat_transfer_owner(uuid,uuid)', 'chat_delete(uuid)', 'delete_chat_message(bigint)',
    'admin_set_chat_verified(uuid,boolean)', 'admin_find_chat(text)', 'my_chats()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', _f);
    execute format('grant execute on function public.%s to authenticated', _f);
  end loop;
end $$;
