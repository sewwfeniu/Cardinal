-- =====================================================================
-- 0012: бот поддержки @support. Пользователь пишет ему как в обычный чат,
--       сотрудники (право manage_support) отвечают от имени бота.
-- =====================================================================
create or replace function public.support_id() returns uuid language sql immutable as $$
  select '00000000-0000-0000-0000-00000000c4d2'::uuid
$$;

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, banned_until)
values (public.support_id(), 'authenticated', 'authenticated', 'support@cardinal.invalid', '', now(),
        '{"username":"support","display_name":"Поддержка Cardinal"}'::jsonb, '2999-01-01')
on conflict (id) do nothing;

update public.profiles
set username = 'support', display_name = 'Поддержка Cardinal',
    bio = 'Официальная поддержка. Напишите нам: вопросы по аккаунту, покупкам, жалобам и верификации.',
    is_verified = true
where id = public.support_id();

-- Пользователь открывает чат с поддержкой (создаётся при первом обращении, с приветствием)
create or replace function public.support_open()
returns uuid language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _chat uuid;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  _chat := public.start_direct_chat(public.support_id());
  if not exists (select 1 from public.messages where chat_id = _chat) then
    insert into public.messages (chat_id, sender_id, body) values (_chat, public.support_id(),
      E'Здравствуйте! Это поддержка Cardinal.\n\nОпишите вопрос одним сообщением: что случилось и к какому аккаунту или покупке это относится. Мы ответим здесь же. Ответ на жалобу, верификацию или обжалование тоже придёт в этот чат.');
  end if;
  return _chat;
end;
$$;

-- Очередь поддержки: сначала те, кому ещё не ответили
create or replace function public.support_inbox()
returns table (user_id uuid, username text, display_name text, last_body text, last_at timestamptz, waiting boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manage_support') then raise exception 'forbidden'; end if;
  return query
  select p.id, p.username, p.display_name, lm.body, lm.created_at, (lm.sender_id <> public.support_id())
  from public.chat_members cm
  join public.chats c on c.id = cm.chat_id and c.type = 'direct'
  join public.chat_members peer on peer.chat_id = c.id and peer.user_id <> public.support_id()
  join public.profiles p on p.id = peer.user_id
  cross join lateral (select m.body, m.created_at, m.sender_id from public.messages m
                      where m.chat_id = c.id and m.deleted_at is null order by m.created_at desc limit 1) lm
  where cm.user_id = public.support_id()
  order by (lm.sender_id <> public.support_id()) desc, lm.created_at desc
  limit 100;
end;
$$;

create or replace function public.support_thread(_user uuid)
returns table (id bigint, from_support boolean, body text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare _chat uuid;
begin
  if not public.has_perm('manage_support') then raise exception 'forbidden'; end if;
  select c.id into _chat from public.chats c
  join public.chat_members a on a.chat_id = c.id and a.user_id = public.support_id()
  join public.chat_members b on b.chat_id = c.id and b.user_id = _user
  where c.type = 'direct' limit 1;
  if _chat is null then return; end if;
  return query
  select m.id, m.sender_id = public.support_id(), m.body, m.created_at
  from public.messages m where m.chat_id = _chat and m.deleted_at is null
  order by m.created_at desc limit 100;
end;
$$;

create or replace function public.support_reply(_user uuid, _text text)
returns void language plpgsql security definer set search_path = public as $$
declare _chat uuid;
begin
  if not public.has_perm('manage_support') then raise exception 'forbidden'; end if;
  if _text is null or char_length(trim(_text)) < 1 then raise exception 'reply_required'; end if;
  if not exists (select 1 from public.profiles where id = _user and not is_system and id <> public.support_id()) then
    raise exception 'user_not_found';
  end if;
  select c.id into _chat from public.chats c
  join public.chat_members a on a.chat_id = c.id and a.user_id = public.support_id()
  join public.chat_members b on b.chat_id = c.id and b.user_id = _user
  where c.type = 'direct' limit 1;
  if _chat is null then
    insert into public.chats (type, created_by) values ('direct', public.support_id()) returning id into _chat;
    insert into public.chat_members (chat_id, user_id) values (_chat, public.support_id());
    insert into public.chat_members (chat_id, user_id, last_read_at) values (_chat, _user, 'epoch');
  end if;
  insert into public.messages (chat_id, sender_id, body) values (_chat, public.support_id(), left(trim(_text), 4096));
  perform public.audit('support_reply', _user, '{}'::jsonb);
end;
$$;

revoke execute on function public.support_open(), public.support_inbox(), public.support_thread(uuid), public.support_reply(uuid, text) from public, anon;
grant execute on function public.support_open(), public.support_inbox(), public.support_thread(uuid), public.support_reply(uuid, text) to authenticated;
