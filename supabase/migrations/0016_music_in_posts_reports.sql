-- 0016: музыка в постах, жалобы на треки.

create or replace function public.schema_version() returns int language sql immutable as $$ select 16 $$;

-- ---------- Трек в посте ----------
create table public.post_tracks (
  post_id bigint primary key references public.posts(id) on delete cascade,
  track_id uuid not null references public.tracks(id) on delete cascade
);
alter table public.post_tracks enable row level security;
revoke all on public.post_tracks from anon, authenticated, public;

-- Трек, прикреплённый к посту, виден всем (как и трек в профиле): автор сам решил его показать
create or replace function public._track_rows(_ids uuid[])
returns setof public.track_row language sql stable security definer set search_path = public as $$
  select t.id, t.title, t.artist, t.description, t.cover_path, t.path, t.duration, t.lyrics, t.plays, t.likes,
         exists (select 1 from public.track_likes l where l.track_id = t.id and l.user_id = auth.uid()),
         t.owner_id = auth.uid(), t.status,
         case when t.owner_id = auth.uid() then t.reject_reason end, t.created_at
  from public.tracks t
  where t.id = any(_ids)
    and (t.status = 'approved' or t.owner_id = auth.uid()
         or exists (select 1 from public.profile_tracks pt where pt.track_id = t.id)
         or exists (select 1 from public.post_tracks pp where pp.track_id = t.id))
$$;
revoke execute on function public._track_rows(uuid[]) from public, anon, authenticated;

-- Прикрепить трек к своему только что созданному посту (повтор безопасен)
create or replace function public.post_attach_track(_post bigint, _track uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _p public.posts;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  select * into _p from public.posts where id = _post and author_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'invalid_target'; end if;
  if _p.created_at < now() - interval '15 minutes' then raise exception 'track_locked'; end if;
  if not exists (select 1 from public.tracks where id = _track and (status = 'approved' or owner_id = auth.uid())) then
    raise exception 'track_not_found';
  end if;
  insert into public.post_tracks (post_id, track_id) values (_post, _track)
  on conflict (post_id) do update set track_id = excluded.track_id;
end;
$$;

-- Треки для набора постов, только для видимых зрителю постов
create or replace function public.post_tracks_for(_ids bigint[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('post_id', pt.post_id, 'track', to_jsonb(r)))
    from public.post_tracks pt
    join public.posts p on p.id = pt.post_id and p.deleted_at is null and not public.viewer_hidden(p.author_id)
    cross join lateral public._track_rows(array[pt.track_id]) r
    where pt.post_id = any(_ids[1:100])
  ), '[]'::jsonb);
end;
$$;

-- ---------- Жалобы на треки ----------
alter table public.reports drop constraint if exists reports_target_type_check;
alter table public.reports add constraint reports_target_type_check
  check (target_type in ('user', 'message', 'post', 'comment', 'channel', 'group', 'track'));

create or replace function public.create_report(_type text, _target text, _reason text, _details text default '')
returns bigint language plpgsql security definer set search_path = public as $$
declare
  _me   uuid := auth.uid();
  _id   bigint;
  _user uuid;
  _snap text := '';
  _msg  public.messages;
  _post public.posts;
  _com  public.comments;
  _trk  public.tracks;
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
    _snap := _msg.body;
  elsif _type = 'post' then
    select * into _post from public.posts where id = _target::bigint and deleted_at is null;
    if not found or _post.author_id = _me or public.viewer_hidden(_post.author_id) then raise exception 'invalid_target'; end if;
    _user := _post.author_id;
    _snap := _post.body || case when exists (select 1 from public.post_media where post_id = _post.id)
      then E'\n[медиа: ' || (select count(*) from public.post_media where post_id = _post.id) || ']' else '' end
      || case when _post.is_nsfw then E'\n[18+]' else '' end;
  elsif _type = 'comment' then
    select * into _com from public.comments where id = _target::bigint and deleted_at is null;
    if not found or _com.author_id = _me or public.viewer_hidden(_com.author_id) or not public.post_visible(_com.post_id) then
      raise exception 'invalid_target';
    end if;
    _user := _com.author_id;
    _snap := _com.body;
  elsif _type = 'track' then
    begin select * into _trk from public.tracks where id = _target::uuid; exception when others then raise exception 'invalid_target'; end;
    if not found or _trk.owner_id = _me or not exists (select 1 from public._track_rows(array[_trk.id])) then raise exception 'invalid_target'; end if;
    _user := _trk.owner_id;
    _snap := 'Трек «' || _trk.title || '» · ' || _trk.artist || coalesce(E'\n' || _trk.description, '');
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

revoke execute on function public.post_attach_track(bigint, uuid), public.post_tracks_for(bigint[]) from public, anon;
grant execute on function public.post_attach_track(bigint, uuid), public.post_tracks_for(bigint[]) to authenticated;
