-- =====================================================================
-- Cardinal, миграция 0006: фото, видео, файлы, голосовые сообщения, стикеры
-- Файлы чатов лежат в ПРИВАТНОМ хранилище `chat-media`: путь {chat_id}/{user_id}/{файл}.
-- Читать файл могут только участники этого чата (ссылки выдаются временные).
-- Выполнять после 0005.
-- =====================================================================

alter table public.messages
  add column if not exists kind text not null default 'text'
    check (kind in ('text', 'image', 'video', 'file', 'voice', 'sticker')),
  add column if not exists attachment jsonb;

alter table public.messages drop constraint if exists body_len;
alter table public.messages add constraint body_len check (
  deleted_at is not null
  or (kind = 'text' and char_length(body) between 1 and 4096)
  or (kind <> 'text' and char_length(body) <= 1024)
);

-- Каталог стикеров (картинки лежат в приложении, на сервере — только список для проверки)
create table if not exists public.sticker_packs (
  id         text primary key check (id ~ '^[a-z0-9_]{2,32}$'),
  title      text not null,
  sort_order int  not null default 0
);
create table if not exists public.stickers (
  id         text primary key,          -- вид «pack/name»
  pack_id    text not null references public.sticker_packs(id) on delete cascade,
  emoji      text not null default '',
  sort_order int  not null default 0,
  check (id ~ '^[a-z0-9_]{2,32}/[a-z0-9_]{1,40}$' and split_part(id, '/', 1) = pack_id)
);
alter table public.sticker_packs enable row level security;
alter table public.stickers enable row level security;
revoke all on public.sticker_packs, public.stickers from anon, authenticated;
grant select on public.sticker_packs, public.stickers to authenticated;
create policy sticker_packs_read on public.sticker_packs for select to authenticated using (true);
create policy stickers_read on public.stickers for select to authenticated using (true);

insert into public.sticker_packs (id, title, sort_order) values ('basic', 'Эмоции', 0) on conflict do nothing;
insert into public.stickers (id, pack_id, emoji, sort_order)
select 'basic/' || n, 'basic', e, o from (values
  ('hello', '👋', 1), ('ok', '👌', 2), ('haha', '😂', 3), ('thanks', '🙏', 4),
  ('love', '😍', 5), ('sad', '😢', 6), ('angry', '😡', 7), ('wow', '😮', 8),
  ('cool', '😎', 9), ('sleep', '😴', 10), ('think', '🤔', 11), ('party', '🥳', 12),
  ('sorry', '😔', 13), ('yes', '👍', 14), ('no', '👎', 15), ('bye', '👋', 16)
) as t(n, e, o) on conflict do nothing;

-- ---------------------------------------------------------------------
-- Проверка вложений при отправке
-- ---------------------------------------------------------------------
create or replace function public.messages_attachment_guard()
returns trigger language plpgsql as $$
declare
  _a    jsonb := new.attachment;
  _path text;
  _size numeric;
  _mime text;
begin
  if new.kind = 'text' then
    if _a is not null then raise exception 'invalid_attachment'; end if;
    return new;
  end if;
  if _a is null or jsonb_typeof(_a) <> 'object' then raise exception 'invalid_attachment'; end if;

  if new.kind = 'sticker' then
    if not exists (select 1 from public.stickers where id = _a->>'sticker') then raise exception 'invalid_attachment'; end if;
    new.attachment := jsonb_build_object('sticker', _a->>'sticker');
    new.body := '';
    return new;
  end if;

  _path := _a->>'path';
  _mime := lower(coalesce(_a->>'mime', ''));
  _size := (_a->>'size')::numeric;
  -- файл должен лежать в папке этого чата и принадлежать отправителю
  if _path is null or _path !~ ('^' || new.chat_id::text || '/' || new.sender_id::text || '/[A-Za-z0-9._-]{1,120}$') or _path like '%..%' then
    raise exception 'invalid_attachment';
  end if;
  if _size is null or _size <= 0 or _size > (case new.kind when 'voice' then 10485760 else 52428800 end) then
    raise exception 'file_too_big';
  end if;
  if _mime !~ '^[a-z0-9.+-]{1,40}/[a-z0-9.+-]{1,80}$' then raise exception 'invalid_attachment'; end if;
  if (new.kind = 'image' and _mime not like 'image/%')
     or (new.kind = 'video' and _mime not like 'video/%')
     or (new.kind = 'voice' and _mime not like 'audio/%') then
    raise exception 'invalid_attachment';
  end if;
  if length(coalesce(_a->>'name', '')) > 200 then raise exception 'invalid_attachment'; end if;
  if new.kind = 'voice' and coalesce((_a->>'duration')::numeric, 0) not between 0 and 3600 then
    raise exception 'invalid_attachment';
  end if;
  -- в сообщение попадают только известные поля
  new.attachment := jsonb_strip_nulls(jsonb_build_object(
    'path', _path, 'name', left(_a->>'name', 200), 'size', _size, 'mime', _mime,
    'duration', case when new.kind = 'voice' then (_a->>'duration')::numeric end,
    'width', (_a->>'width')::int, 'height', (_a->>'height')::int
  ));
  return new;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'invalid_attachment';
end;
$$;
drop trigger if exists messages_attachment_guard_trg on public.messages;
create trigger messages_attachment_guard_trg before insert on public.messages
  for each row execute function public.messages_attachment_guard();

-- Тип и вложение после отправки менять нельзя; при удалении сообщения ссылка на файл стирается
create or replace function public.messages_guard()
returns trigger language plpgsql as $$
begin
  if new.chat_id <> old.chat_id or new.sender_id <> old.sender_id or new.created_at <> old.created_at or new.kind <> old.kind then
    raise exception 'immutable message fields';
  end if;
  if old.deleted_at is not null then
    raise exception 'message_deleted';
  end if;
  if new.deleted_at is not null then
    new.body := '';
    new.attachment := null;
  else
    if new.attachment is distinct from old.attachment then raise exception 'immutable message fields'; end if;
    if new.body is distinct from old.body then
      new.edited_at := now();
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Приватное хранилище файлов чатов
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('chat-media', 'chat-media', false, 52428800)
    on conflict (id) do update set public = false, file_size_limit = 52428800;

    execute 'drop policy if exists chat_media_insert on storage.objects';
    execute $p$create policy chat_media_insert on storage.objects for insert to authenticated
      with check (
        bucket_id = 'chat-media'
        and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and (storage.foldername(name))[2] = auth.uid()::text
        and public.is_chat_member(((storage.foldername(name))[1])::uuid)
        and public.me_can_post()
        and public.can_post_in(((storage.foldername(name))[1])::uuid)
        and not public.chat_blocked(((storage.foldername(name))[1])::uuid)
      )$p$;

    execute 'drop policy if exists chat_media_select on storage.objects';
    execute $p$create policy chat_media_select on storage.objects for select to authenticated
      using (
        bucket_id = 'chat-media'
        and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and public.me_not_banned()
        and public.is_chat_member(((storage.foldername(name))[1])::uuid)
      )$p$;

    execute 'drop policy if exists chat_media_delete on storage.objects';
    execute $p$create policy chat_media_delete on storage.objects for delete to authenticated
      using (bucket_id = 'chat-media' and (storage.foldername(name))[2] = auth.uid()::text)$p$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Список чатов: для вложений показываем подпись типа вместо пустого текста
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
    select case
             when m.kind = 'text' then m.body
             when m.body <> '' then
               case m.kind when 'image' then '🖼 ' when 'video' then '🎞 ' when 'voice' then '🎤 ' when 'file' then '📎 ' else '' end || m.body
             else case m.kind when 'image' then '🖼 Фото' when 'video' then '🎞 Видео' when 'voice' then '🎤 Голосовое сообщение'
                              when 'file' then '📎 ' || coalesce(m.attachment->>'name', 'Файл')
                              when 'sticker' then coalesce((select s.emoji from public.stickers s where s.id = m.attachment->>'sticker'), '') || ' Стикер'
                              else '' end
           end as body,
           m.created_at, sp.display_name as sender_name
    from public.messages m join public.profiles sp on sp.id = m.sender_id
    where m.chat_id = c.id and m.deleted_at is null order by m.created_at desc limit 1
  ) lm on true
  where me.user_id = auth.uid() and public.me_not_banned()
  order by coalesce(lm.created_at, c.created_at) desc;
$$;
revoke execute on function public.my_chats() from public, anon;
grant execute on function public.my_chats() to authenticated;
