-- 0014: Th music. Своя музыка пользователей: загрузка, поиск, сердечки, «Моя волна», музыка в профиле.
-- Каталоги с лицензиями (Jamendo и т.п.) подключаются позже отдельным источником.

create or replace function public.schema_version() returns int language sql immutable as $$ select 14 $$;

create table public.tracks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  artist text not null check (char_length(artist) between 1 and 80),
  path text not null check (char_length(path) between 10 and 300),
  duration int not null check (duration between 1 and 3600),
  lyrics text check (lyrics is null or char_length(lyrics) <= 5000),
  plays bigint not null default 0,
  likes int not null default 0,
  created_at timestamptz not null default now(),
  constraint tracks_path_owner check (path like owner_id::text || '/%')
);
create index tracks_owner_idx on public.tracks (owner_id, created_at desc);
create index tracks_likes_idx on public.tracks (likes desc, created_at desc);

create table public.track_likes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  track_id uuid not null references public.tracks(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, track_id)
);
create index track_likes_track_idx on public.track_likes (track_id);

create table public.profile_tracks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  track_id uuid not null references public.tracks(id) on delete cascade,
  position int not null check (position between 0 and 9),
  primary key (user_id, track_id),
  unique (user_id, position) deferrable initially deferred
);

alter table public.tracks enable row level security;
alter table public.track_likes enable row level security;
alter table public.profile_tracks enable row level security;
create policy tracks_read on public.tracks for select to authenticated using (true);
create policy likes_read_own on public.track_likes for select to authenticated using (user_id = auth.uid());
create policy profile_tracks_read on public.profile_tracks for select to authenticated using (true);
revoke all on public.tracks, public.track_likes, public.profile_tracks from anon, public;
revoke insert, update, delete on public.tracks, public.track_likes, public.profile_tracks from authenticated;
grant select on public.tracks, public.track_likes, public.profile_tracks to authenticated;

-- Хранилище файлов: публичное чтение, запись только в свою папку, только аудио до 15 МБ
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('music', 'music', true, 15728640,
      array['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav'])
    on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
    execute 'drop policy if exists music_insert on storage.objects';
    execute $p$create policy music_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'music' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
    execute 'drop policy if exists music_delete on storage.objects';
    execute $p$create policy music_delete on storage.objects for delete to authenticated
      using (bucket_id = 'music' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
  end if;
end $$;

-- Строка трека для клиента
create type public.track_row as (
  id uuid, owner_id uuid, owner_name text, owner_username text, title text, artist text,
  path text, duration int, lyrics text, plays bigint, likes int, liked boolean, created_at timestamptz
);

create or replace function public._track_rows(_where_ids uuid[])
returns setof public.track_row language sql stable security definer set search_path = public as $$
  select t.id, t.owner_id, p.display_name, p.username, t.title, t.artist, t.path, t.duration, t.lyrics,
         t.plays, t.likes,
         exists (select 1 from public.track_likes l where l.track_id = t.id and l.user_id = auth.uid()),
         t.created_at
  from public.tracks t join public.profiles p on p.id = t.owner_id
  where t.id = any(_where_ids)
$$;
revoke execute on function public._track_rows(uuid[]) from public, anon, authenticated;

-- Регистрация загруженного файла (сам файл клиент кладёт в bucket music/<uid>/...)
create or replace function public.music_add(_title text, _artist text, _path text, _duration int, _lyrics text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if (select count(*) from public.tracks where owner_id = auth.uid()) >= 100 then raise exception 'music_limit'; end if;
  if _path not like auth.uid()::text || '/%' then raise exception 'bad_path'; end if;
  insert into public.tracks (owner_id, title, artist, path, duration, lyrics)
  values (auth.uid(), btrim(_title), btrim(_artist), _path, _duration, nullif(btrim(coalesce(_lyrics, '')), ''))
  returning id into _id;
  return _id;
end;
$$;

-- Удаление: автор или персонал (модерация). Файл из хранилища удаляет клиент автора.
create or replace function public.music_delete(_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare _t public.tracks;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into _t from public.tracks where id = _id;
  if not found then raise exception 'track_not_found'; end if;
  if _t.owner_id <> auth.uid() then
    if not public.has_perm('manage_support') then raise exception 'forbidden'; end if;
    perform public.audit('music_delete', _t.owner_id, jsonb_build_object('track', _id, 'title', _t.title));
  end if;
  delete from public.tracks where id = _id;
  return _t.path;
end;
$$;

create or replace function public.music_search(_q text default '', _limit int default 30, _offset int default 0)
returns setof public.track_row language plpgsql stable security definer set search_path = public as $$
declare _ids uuid[]; _term text := btrim(coalesce(_q, ''));
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select coalesce(array_agg(x.id), '{}') into _ids from (
    select t.id from public.tracks t
    where _term = '' or t.title ilike '%' || replace(replace(_term, '%', ''), '_', '') || '%'
       or t.artist ilike '%' || replace(replace(_term, '%', ''), '_', '') || '%'
    order by t.likes desc, t.created_at desc
    limit least(greatest(_limit, 1), 50) offset greatest(_offset, 0)
  ) x;
  return query select r.* from public._track_rows(_ids) r
    order by r.likes desc, r.created_at desc;
end;
$$;

create or replace function public.music_liked()
returns setof public.track_row language plpgsql stable security definer set search_path = public as $$
declare _ids uuid[];
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select coalesce(array_agg(track_id order by created_at desc), '{}') into _ids from public.track_likes where user_id = auth.uid();
  return query select r.* from public._track_rows(_ids) r order by array_position(_ids, r.id);
end;
$$;

create or replace function public.music_mine()
returns setof public.track_row language plpgsql stable security definer set search_path = public as $$
declare _ids uuid[];
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select coalesce(array_agg(id order by created_at desc), '{}') into _ids from public.tracks where owner_id = auth.uid();
  return query select r.* from public._track_rows(_ids) r order by r.created_at desc;
end;
$$;

create or replace function public.music_like(_id uuid, _on boolean)
returns int language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if not exists (select 1 from public.tracks where id = _id) then raise exception 'track_not_found'; end if;
  if _on then
    insert into public.track_likes (user_id, track_id) values (auth.uid(), _id) on conflict do nothing;
  else
    delete from public.track_likes where user_id = auth.uid() and track_id = _id;
  end if;
  update public.tracks set likes = (select count(*) from public.track_likes where track_id = _id) where id = _id
  returning likes into _n;
  return _n;
end;
$$;

-- Счётчик прослушиваний (не накручивается чаще раза в минуту на пару пользователь/трек)
create table public.track_plays (user_id uuid not null, track_id uuid not null, at timestamptz not null default now(), primary key (user_id, track_id));
alter table public.track_plays enable row level security;
revoke all on public.track_plays from anon, authenticated, public;

create or replace function public.music_play(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  insert into public.track_plays (user_id, track_id) values (auth.uid(), _id)
  on conflict (user_id, track_id) do update set at = now() where public.track_plays.at < now() - interval '1 minute';
  if found then update public.tracks set plays = plays + 1 where id = _id; end if;
exception when foreign_key_violation then null;
end;
$$;

-- «Моя волна»: треки авторов и артистов, которых вы лайкали, плюс популярное; уже лайкнутые не повторяются
create or replace function public.music_wave(_limit int default 20)
returns setof public.track_row language plpgsql stable security definer set search_path = public as $$
declare _ids uuid[];
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select coalesce(array_agg(x.id), '{}') into _ids from (
    select t.id,
      (case when exists (select 1 from public.track_likes l join public.tracks lt on lt.id = l.track_id
                         where l.user_id = auth.uid() and (lt.owner_id = t.owner_id or lower(lt.artist) = lower(t.artist))) then 1000 else 0 end
       + t.likes * 5 + random() * 40) as score
    from public.tracks t
    where not exists (select 1 from public.track_likes l where l.user_id = auth.uid() and l.track_id = t.id)
    order by score desc
    limit least(greatest(_limit, 1), 50)
  ) x;
  return query select r.* from public._track_rows(_ids) r order by array_position(_ids, r.id);
end;
$$;

-- Музыка в профиле: до 10 треков, порядок важен, первый — главный
create or replace function public.profile_music_set(_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare _n int := coalesce(array_length(_ids, 1), 0);
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if _n > 10 then raise exception 'music_profile_limit'; end if;
  if (select count(distinct x) from unnest(_ids) x) <> _n then raise exception 'duplicate_track'; end if;
  if (select count(*) from public.tracks where id = any(_ids)) <> _n then raise exception 'track_not_found'; end if;
  delete from public.profile_tracks where user_id = auth.uid();
  insert into public.profile_tracks (user_id, track_id, position)
  select auth.uid(), x.id, x.ord - 1 from unnest(_ids) with ordinality as x(id, ord);
end;
$$;

create or replace function public.profile_music(_uid uuid)
returns setof public.track_row language plpgsql stable security definer set search_path = public as $$
declare _ids uuid[];
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select coalesce(array_agg(track_id order by position), '{}') into _ids from public.profile_tracks where user_id = _uid;
  return query select r.* from public._track_rows(_ids) r order by array_position(_ids, r.id);
end;
$$;

revoke execute on function public.music_add(text, text, text, int, text), public.music_delete(uuid),
  public.music_search(text, int, int), public.music_liked(), public.music_mine(), public.music_like(uuid, boolean),
  public.music_play(uuid), public.music_wave(int), public.profile_music_set(uuid[]), public.profile_music(uuid) from public, anon;
grant execute on function public.music_add(text, text, text, int, text), public.music_delete(uuid),
  public.music_search(text, int, int), public.music_liked(), public.music_mine(), public.music_like(uuid, boolean),
  public.music_play(uuid), public.music_wave(int), public.profile_music_set(uuid[]), public.profile_music(uuid) to authenticated;
