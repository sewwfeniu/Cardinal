-- 0015: каталог музыки с модерацией. Загрузка = личный трек. «На выпуск» = заявка. Администрация принимает или отклоняет.
-- В каталоге не показывается ни кто загрузил, ни кто одобрил.

create or replace function public.schema_version() returns int language sql immutable as $$ select 15 $$;

alter table public.tracks
  add column status text not null default 'private' check (status in ('private', 'pending', 'approved', 'rejected')),
  add column description text check (description is null or char_length(description) <= 1000),
  add column cover_path text check (cover_path is null or (char_length(cover_path) between 10 and 300)),
  add column reject_reason text,
  add column submitted_at timestamptz,
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references public.profiles(id) on delete set null;
alter table public.tracks add constraint tracks_cover_owner check (cover_path is null or cover_path like owner_id::text || '/%');
create index tracks_status_idx on public.tracks (status, submitted_at);

drop policy tracks_read on public.tracks;
create policy tracks_read on public.tracks for select to authenticated
  using (status = 'approved' or owner_id = auth.uid() or public.has_perm('manage_support'));

-- Обложки лежат в том же бакете (картинки)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    update storage.buckets set allowed_mime_types = array['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav', 'image/jpeg', 'image/png', 'image/webp']
    where id = 'music';
  end if;
end $$;

drop type public.track_row cascade;  -- удаляет зависимые функции, ниже они создаются заново
create type public.track_row as (
  id uuid, title text, artist text, description text, cover_path text, path text, duration int, lyrics text,
  plays bigint, likes int, liked boolean, mine boolean, status text, reject_reason text, created_at timestamptz
);

-- Трек виден: одобренный, свой или выбранный владельцем в профиль. Автор в строке НЕ возвращается.
create or replace function public._track_rows(_ids uuid[])
returns setof public.track_row language sql stable security definer set search_path = public as $$
  select t.id, t.title, t.artist, t.description, t.cover_path, t.path, t.duration, t.lyrics, t.plays, t.likes,
         exists (select 1 from public.track_likes l where l.track_id = t.id and l.user_id = auth.uid()),
         t.owner_id = auth.uid(), t.status,
         case when t.owner_id = auth.uid() then t.reject_reason end, t.created_at
  from public.tracks t
  where t.id = any(_ids)
    and (t.status = 'approved' or t.owner_id = auth.uid()
         or exists (select 1 from public.profile_tracks pt where pt.track_id = t.id))
$$;
revoke execute on function public._track_rows(uuid[]) from public, anon, authenticated;

drop function public.music_add(text, text, text, int, text);
create or replace function public.music_add(_title text, _artist text, _path text, _duration int, _lyrics text default null,
                                            _description text default null, _cover text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if (select count(*) from public.tracks where owner_id = auth.uid()) >= 100 then raise exception 'music_limit'; end if;
  if _path not like auth.uid()::text || '/%' then raise exception 'bad_path'; end if;
  if _cover is not null and _cover not like auth.uid()::text || '/%' then raise exception 'bad_path'; end if;
  insert into public.tracks (owner_id, title, artist, path, duration, lyrics, description, cover_path)
  values (auth.uid(), btrim(_title), btrim(_artist), _path, _duration, nullif(btrim(coalesce(_lyrics, '')), ''),
          nullif(btrim(coalesce(_description, '')), ''), _cover)
  returning id into _id;
  return _id;
end;
$$;

-- Правка данных: пока трек личный или отклонён (после одобрения и на проверке менять нельзя)
create or replace function public.music_update(_id uuid, _title text, _artist text, _description text, _lyrics text, _cover text)
returns void language plpgsql security definer set search_path = public as $$
declare _t public.tracks;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  select * into _t from public.tracks where id = _id and owner_id = auth.uid();
  if not found then raise exception 'track_not_found'; end if;
  if _t.status not in ('private', 'rejected') then raise exception 'track_locked'; end if;
  if _cover is not null and _cover not like auth.uid()::text || '/%' then raise exception 'bad_path'; end if;
  update public.tracks set title = btrim(_title), artist = btrim(_artist),
    description = nullif(btrim(coalesce(_description, '')), ''), lyrics = nullif(btrim(coalesce(_lyrics, '')), ''),
    cover_path = _cover where id = _id;
end;
$$;

create or replace function public.music_submit(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _t public.tracks;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  select * into _t from public.tracks where id = _id and owner_id = auth.uid();
  if not found then raise exception 'track_not_found'; end if;
  if _t.status not in ('private', 'rejected') then raise exception 'track_locked'; end if;
  if (select count(*) from public.tracks where owner_id = auth.uid() and status = 'pending') >= 5 then raise exception 'too_many_pending'; end if;
  update public.tracks set status = 'pending', submitted_at = now(), reject_reason = null where id = _id;
end;
$$;

create or replace function public.music_withdraw(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.tracks set status = 'private', submitted_at = null where id = _id and owner_id = auth.uid() and status = 'pending';
  if not found then raise exception 'track_not_found'; end if;
end;
$$;

-- Модерация
create or replace function public.admin_music_queue()
returns table (id uuid, owner_id uuid, owner_username text, owner_name text, title text, artist text, description text,
               cover_path text, path text, duration int, lyrics text, submitted_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manage_support') then raise exception 'forbidden'; end if;
  return query
    select t.id, t.owner_id, p.username, p.display_name, t.title, t.artist, t.description, t.cover_path, t.path, t.duration, t.lyrics, t.submitted_at
    from public.tracks t join public.profiles p on p.id = t.owner_id
    where t.status = 'pending' order by t.submitted_at;
end;
$$;

create or replace function public.admin_music_decide(_id uuid, _approve boolean, _reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare _t public.tracks;
begin
  if not public.has_perm('manage_support') then raise exception 'forbidden'; end if;
  select * into _t from public.tracks where id = _id and status = 'pending' for update;
  if not found then raise exception 'track_not_found'; end if;
  if not _approve and char_length(btrim(coalesce(_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  update public.tracks set status = case when _approve then 'approved' else 'rejected' end,
    reject_reason = case when _approve then null else btrim(_reason) end,
    reviewed_at = now(), reviewed_by = auth.uid() where id = _id;
  perform public.audit(case when _approve then 'music_approve' else 'music_reject' end, _t.owner_id,
                       jsonb_build_object('track', _id, 'title', _t.title));
  perform public.system_send(_t.owner_id,
    case when _approve then 'Ваш трек «' || _t.title || '» одобрен и появился в каталоге Th music.'
         else 'Ваш трек «' || _t.title || '» не прошёл проверку. Причина: ' || btrim(_reason) || '. Вы можете исправить данные и отправить снова.' end);
end;
$$;

-- Каталог: только одобренное
create or replace function public.music_search(_q text default '', _limit int default 30, _offset int default 0)
returns setof public.track_row language plpgsql stable security definer set search_path = public as $$
declare _ids uuid[]; _term text := replace(replace(btrim(coalesce(_q, '')), '%', ''), '_', '');
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select coalesce(array_agg(x.id), '{}') into _ids from (
    select t.id from public.tracks t
    where t.status = 'approved' and (_term = '' or t.title ilike '%' || _term || '%' or t.artist ilike '%' || _term || '%')
    order by t.likes desc, t.created_at desc
    limit least(greatest(_limit, 1), 50) offset greatest(_offset, 0)
  ) x;
  return query select r.* from public._track_rows(_ids) r order by r.likes desc, r.created_at desc;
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
    where t.status = 'approved'
      and not exists (select 1 from public.track_likes l where l.user_id = auth.uid() and l.track_id = t.id)
    order by score desc
    limit least(greatest(_limit, 1), 50)
  ) x;
  return query select r.* from public._track_rows(_ids) r order by array_position(_ids, r.id);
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

-- В профиль можно только одобренное или своё
create or replace function public.profile_music_set(_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare _n int := coalesce(array_length(_ids, 1), 0);
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if _n > 10 then raise exception 'music_profile_limit'; end if;
  if (select count(distinct x) from unnest(_ids) x) <> _n then raise exception 'duplicate_track'; end if;
  if (select count(*) from public.tracks where id = any(_ids) and (status = 'approved' or owner_id = auth.uid())) <> _n then raise exception 'track_not_found'; end if;
  delete from public.profile_tracks where user_id = auth.uid();
  insert into public.profile_tracks (user_id, track_id, position)
  select auth.uid(), x.id, x.ord - 1 from unnest(_ids) with ordinality as x(id, ord);
end;
$$;

-- Лайкать можно то, что видно (одобренное, своё или лежащее в чьём-то профиле)
create or replace function public.music_like(_id uuid, _on boolean)
returns int language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if not exists (select 1 from public._track_rows(array[_id])) then raise exception 'track_not_found'; end if;
  if _on then
    insert into public.track_likes (user_id, track_id) values (auth.uid(), _id) on conflict do nothing;
  else
    delete from public.track_likes where user_id = auth.uid() and track_id = _id;
  end if;
  update public.tracks set likes = (select count(*) from public.track_likes where track_id = _id) where id = _id returning likes into _n;
  return _n;
end;
$$;

revoke execute on function public.music_add(text, text, text, int, text, text, text), public.music_update(uuid, text, text, text, text, text),
  public.music_submit(uuid), public.music_withdraw(uuid), public.admin_music_queue(), public.admin_music_decide(uuid, boolean, text),
  public.music_search(text, int, int), public.music_liked(), public.music_mine(), public.music_wave(int),
  public.profile_music(uuid), public.profile_music_set(uuid[]), public.music_like(uuid, boolean) from public, anon;
grant execute on function public.music_add(text, text, text, int, text, text, text), public.music_update(uuid, text, text, text, text, text),
  public.music_submit(uuid), public.music_withdraw(uuid), public.admin_music_queue(), public.admin_music_decide(uuid, boolean, text),
  public.music_search(text, int, int), public.music_liked(), public.music_mine(), public.music_wave(int),
  public.profile_music(uuid), public.profile_music_set(uuid[]), public.music_like(uuid, boolean) to authenticated;
