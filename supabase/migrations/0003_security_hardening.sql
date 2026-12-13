-- Cardinal · migration 0003 · MVP production hardening
-- Run after 0001_init.sql and 0002_system_wallet.sql.
-- Serializes operations that otherwise race under concurrent requests.

-- Prevent two concurrent requests from creating duplicate direct chats
-- for the same pair of users.
create or replace function public.start_direct_chat(_other uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  _me uuid := auth.uid();
  _chat uuid;
  _pair_key text;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _other is null or _other = _me then raise exception 'invalid_user'; end if;
  if not exists (select 1 from public.profiles where id = _other) then
    raise exception 'user_not_found';
  end if;

  _pair_key := least(_me::text, _other::text) || ':' || greatest(_me::text, _other::text);
  perform pg_advisory_xact_lock(hashtextextended('direct-chat:' || _pair_key, 0));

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

-- Make the per-user message limit atomic for concurrent inserts.
create or replace function public.messages_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _cnt int;
begin
  if new.sender_id = public.sys_id() then return new; end if;

  perform pg_advisory_xact_lock(hashtextextended('message-rate:' || new.sender_id::text, 0));

  select count(*) into _cnt
  from public.messages
  where sender_id = new.sender_id
    and created_at > now() - interval '10 seconds';

  if _cnt >= 30 then
    raise exception 'rate_limit_exceeded' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke execute on function public.start_direct_chat(uuid) from public, anon;
revoke execute on function public.messages_rate_limit() from public, anon, authenticated;
grant execute on function public.start_direct_chat(uuid) to authenticated;
