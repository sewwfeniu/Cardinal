-- =====================================================================
-- Cardinal · миграция 0004 · этап 4 · Лента (соцсеть)
-- Посты (текст, фото, видео, опросы, метка 18+), редактирование и удаление,
-- лайки, комментарии, репосты, подписки, публичный профиль, жалобы на
-- посты и комментарии, удаление контента командой, хранилище медиа.
-- Запускать ПОСЛЕ 0003_moderation_usernames.sql.
--
-- Все данные ленты клиент читает ТОЛЬКО через функции ниже: так сервер сам
-- скрывает 18+ от тех, кто не подтвердил возраст, блокировки и забаненных.
-- Прямого доступа к таблицам у клиента нет.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Право «удалять контент» для команды
-- ---------------------------------------------------------------------
alter table public.role_permissions drop constraint role_permissions_permission_check;
alter table public.role_permissions add constraint role_permissions_permission_check
  check (permission in (
    'sanction_ban', 'sanction_mute', 'sanction_freeze', 'lift_sanction',
    'view_reports', 'resolve_reports', 'review_verification', 'set_verified',
    'view_users', 'manage_support', 'view_audit', 'manage_usernames', 'delete_content'
  ));
insert into public.role_permissions (role, permission) values
  ('admin', 'delete_content'), ('moderator', 'delete_content')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Подтверждение возраста 18+
-- ---------------------------------------------------------------------
alter table public.profiles add column adult_ok boolean not null default false;
alter table public.profiles add column adult_confirmed_at timestamptz;

create or replace function public.confirm_adult()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  update public.profiles set adult_ok = true, adult_confirmed_at = coalesce(adult_confirmed_at, now())
  where id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- Таблицы
-- ---------------------------------------------------------------------
create table public.posts (
  id          bigint generated always as identity primary key,
  author_id   uuid not null references auth.users(id) on delete cascade,
  client_id   uuid,
  body        text not null default '' check (char_length(body) <= 4000),
  is_nsfw     boolean not null default false,
  repost_of   bigint references public.posts(id) on delete set null,
  has_poll    boolean not null default false,
  created_at  timestamptz not null default now(),
  edited_at   timestamptz,
  deleted_at  timestamptz,
  deleted_by  uuid references auth.users(id) on delete set null
);
create unique index posts_client_uidx on public.posts (author_id, client_id);
create index posts_feed_idx on public.posts (id desc) where deleted_at is null;
create index posts_author_idx on public.posts (author_id, id desc) where deleted_at is null;
create index posts_repost_idx on public.posts (repost_of) where repost_of is not null;
create unique index posts_one_repost_uidx on public.posts (author_id, repost_of)
  where repost_of is not null and deleted_at is null;

create table public.post_media (
  id         bigint generated always as identity primary key,
  post_id    bigint not null references public.posts(id) on delete cascade,
  position   int not null default 0,
  kind       text not null check (kind in ('image', 'video')),
  path       text not null check (char_length(path) <= 300),
  width      int check (width is null or width between 1 and 20000),
  height     int check (height is null or height between 1 and 20000),
  size_bytes bigint check (size_bytes is null or size_bytes between 1 and 52428800)
);
create index post_media_post_idx on public.post_media (post_id);

create table public.post_polls (
  post_id   bigint primary key references public.posts(id) on delete cascade,
  question  text not null check (char_length(question) between 1 and 200),
  multiple  boolean not null default false,
  closes_at timestamptz
);
create table public.poll_options (
  id       bigint generated always as identity primary key,
  post_id  bigint not null references public.post_polls(post_id) on delete cascade,
  position int not null,
  text     text not null check (char_length(text) between 1 and 100)
);
create index poll_options_post_idx on public.poll_options (post_id);
create table public.poll_votes (
  post_id   bigint not null references public.post_polls(post_id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  option_id bigint not null references public.poll_options(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, option_id)
);
create index poll_votes_post_idx on public.poll_votes (post_id);
create index poll_votes_option_idx on public.poll_votes (option_id);

create table public.post_likes (
  post_id    bigint not null references public.posts(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_likes_user_idx on public.post_likes (user_id);

create table public.comments (
  id         bigint generated always as identity primary key,
  post_id    bigint not null references public.posts(id) on delete cascade,
  author_id  uuid not null references auth.users(id) on delete cascade,
  parent_id  bigint references public.comments(id) on delete cascade,
  body       text not null default '' check (char_length(body) <= 1000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id) on delete set null
);
create index comments_post_idx on public.comments (post_id, id);
create table public.comment_likes (
  comment_id bigint not null references public.comments(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  primary key (comment_id, user_id)
);

create table public.follows (
  follower_id uuid not null references auth.users(id) on delete cascade,
  followee_id uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index follows_followee_idx on public.follows (followee_id);

-- Закрываем прямой доступ: только через функции
alter table public.posts         enable row level security;
alter table public.post_media    enable row level security;
alter table public.post_polls    enable row level security;
alter table public.poll_options  enable row level security;
alter table public.poll_votes    enable row level security;
alter table public.post_likes    enable row level security;
alter table public.comments      enable row level security;
alter table public.comment_likes enable row level security;
alter table public.follows       enable row level security;
revoke all on public.posts, public.post_media, public.post_polls, public.poll_options, public.poll_votes,
              public.post_likes, public.comments, public.comment_likes, public.follows
  from anon, authenticated;

-- ---------------------------------------------------------------------
-- Внутренние помощники
-- ---------------------------------------------------------------------

-- Автор скрыт от зрителя: блокировка в любую сторону или автор забанен
create or replace function public.viewer_hidden(_author uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select _author is distinct from auth.uid() and (
    exists (select 1 from public.blocks
            where (blocker_id = auth.uid() and blocked_id = _author)
               or (blocker_id = _author and blocked_id = auth.uid()))
    or public.has_active_sanction(_author, 'ban')
  );
$$;
revoke execute on function public.viewer_hidden(uuid) from public, anon, authenticated;

create or replace function public.post_media_json(_post bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'kind', m.kind, 'path', m.path, 'width', m.width, 'height', m.height
  ) order by m.position), '[]'::jsonb)
  from public.post_media m where m.post_id = _post;
$$;
revoke execute on function public.post_media_json(bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Чтение ленты
-- ---------------------------------------------------------------------
create or replace function public.feed_posts(
  _scope  text default 'all',      -- all | following
  _before bigint default null,     -- постранично: id последнего загруженного
  _limit  int default 20,
  _author uuid default null,       -- только посты этого автора (профиль)
  _post   bigint default null      -- один пост (по ссылке)
)
returns table (
  id bigint, author_id uuid, author_username text, author_name text, author_avatar text, author_verified boolean,
  body text, is_nsfw boolean, locked boolean, created_at timestamptz, edited_at timestamptz,
  like_count bigint, comment_count bigint, repost_count bigint, liked boolean, reposted boolean,
  media jsonb, poll jsonb, repost jsonb
)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  _me    uuid := auth.uid();
  _adult boolean;
  _lim   int := least(greatest(coalesce(_limit, 20), 1), 50);
begin
  if _me is null or not public.me_not_banned() then return; end if;
  select pr.adult_ok into _adult from public.profiles pr where pr.id = _me;

  return query
  select
    p.id, p.author_id, a.username, a.display_name, a.avatar_url, a.is_verified,
    case when p.is_nsfw and not _adult then '' else p.body end,
    p.is_nsfw,
    (p.is_nsfw and not _adult),
    p.created_at, p.edited_at,
    (select count(*) from public.post_likes l where l.post_id = p.id),
    (select count(*) from public.comments c where c.post_id = p.id and c.deleted_at is null),
    (select count(*) from public.posts r where r.repost_of = p.id and r.deleted_at is null),
    exists (select 1 from public.post_likes l where l.post_id = p.id and l.user_id = _me),
    exists (select 1 from public.posts r where r.repost_of = p.id and r.author_id = _me and r.deleted_at is null),
    case when p.is_nsfw and not _adult then '[]'::jsonb else public.post_media_json(p.id) end,
    case when p.has_poll and not (p.is_nsfw and not _adult) then (
      select jsonb_build_object(
        'question', pp.question,
        'multiple', pp.multiple,
        'closes_at', pp.closes_at,
        'closed', (pp.closes_at is not null and pp.closes_at <= now()),
        'total_voters', (select count(distinct v.user_id) from public.poll_votes v where v.post_id = p.id),
        'my_votes', coalesce((select jsonb_agg(v.option_id) from public.poll_votes v
                              where v.post_id = p.id and v.user_id = _me), '[]'::jsonb),
        'options', (select jsonb_agg(jsonb_build_object(
                      'id', o.id, 'text', o.text,
                      'votes', (select count(*) from public.poll_votes v where v.option_id = o.id)
                    ) order by o.position)
                    from public.poll_options o where o.post_id = p.id)
      ) from public.post_polls pp where pp.post_id = p.id
    ) else null end,
    case when p.repost_of is null then null else (
      select case
        when o.id is null or o.deleted_at is not null or public.viewer_hidden(o.author_id)
          then jsonb_build_object('deleted', true)
        else jsonb_build_object(
          'deleted', false, 'id', o.id, 'author_id', o.author_id,
          'author_username', oa.username, 'author_name', oa.display_name, 'author_verified', oa.is_verified,
          'body', case when o.is_nsfw and not _adult then '' else o.body end,
          'is_nsfw', o.is_nsfw, 'locked', (o.is_nsfw and not _adult),
          'created_at', o.created_at,
          'media', case when o.is_nsfw and not _adult then '[]'::jsonb else public.post_media_json(o.id) end)
      end
      from (select 1) s
      left join public.posts o on o.id = p.repost_of
      left join public.profiles oa on oa.id = o.author_id
    ) end
  from public.posts p
  join public.profiles a on a.id = p.author_id
  where p.deleted_at is null
    and (_post is null or p.id = _post)
    and (_before is null or p.id < _before)
    and (_author is null or p.author_id = _author)
    and (_scope <> 'following'
         or p.author_id = _me
         or p.author_id in (select f.followee_id from public.follows f where f.follower_id = _me))
    and not public.viewer_hidden(p.author_id)
  order by p.id desc
  limit _lim;
end;
$$;

-- ---------------------------------------------------------------------
-- Публикация
-- ---------------------------------------------------------------------
create or replace function public.create_post(
  _body text, _nsfw boolean, _media jsonb, _poll jsonb, _repost_of bigint, _client_id uuid
)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  _me     uuid := auth.uid();
  _id     bigint;
  _text   text := trim(coalesce(_body, ''));
  _adult  boolean;
  _root   public.posts;
  _nsfw2  boolean := coalesce(_nsfw, false);
  _item   jsonb;
  _pos    int := 0;
  _opt    text;
  _opts   jsonb;
  _hours  int;
  _closes timestamptz;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if not public.me_can_post() then raise exception 'account_restricted'; end if;

  if _client_id is not null then
    select id into _id from public.posts where author_id = _me and client_id = _client_id;
    if found then return _id; end if;
  end if;

  if (select count(*) from public.posts where author_id = _me and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'rate_limited';
  end if;
  if char_length(_text) > 4000 then raise exception 'body_too_long'; end if;

  select adult_ok into _adult from public.profiles where id = _me;
  _media := coalesce(_media, '[]'::jsonb);
  if jsonb_typeof(_media) <> 'array' then raise exception 'invalid_media'; end if;

  -- репост
  if _repost_of is not null then
    select * into _root from public.posts where id = _repost_of and deleted_at is null;
    if not found then raise exception 'post_not_found'; end if;
    if _root.repost_of is not null then
      select * into _root from public.posts where id = _root.repost_of and deleted_at is null;
      if not found then raise exception 'post_not_found'; end if;
    end if;
    if _root.author_id = _me then raise exception 'cannot_repost_own'; end if;
    if public.viewer_hidden(_root.author_id) then raise exception 'post_not_found'; end if;
    if _root.is_nsfw and not _adult then raise exception 'adult_required'; end if;
    if jsonb_array_length(_media) > 0 or _poll is not null then raise exception 'invalid_repost'; end if;
    _nsfw2 := _nsfw2 or _root.is_nsfw;
  end if;

  if _nsfw2 and not _adult then raise exception 'adult_required'; end if;
  if jsonb_array_length(_media) > 0 and _poll is not null then raise exception 'media_and_poll'; end if;
  if jsonb_array_length(_media) > 10 then raise exception 'too_many_media'; end if;
  if _text = '' and jsonb_array_length(_media) = 0 and _poll is null and _repost_of is null then
    raise exception 'empty_post';
  end if;

  -- проверка медиа заранее: файл должен лежать в папке автора
  for _item in select * from jsonb_array_elements(_media) loop
    if (_item->>'kind') not in ('image', 'video')
       or coalesce(_item->>'path', '') not like (_me::text || '/%')
       or (_item->>'path') like '%..%'
       or char_length(_item->>'path') > 300 then
      raise exception 'invalid_media';
    end if;
  end loop;

  begin
    insert into public.posts (author_id, client_id, body, is_nsfw, repost_of, has_poll)
    values (_me, _client_id, _text, _nsfw2, _root.id, _poll is not null)
    returning id into _id;
  exception when unique_violation then
    if _client_id is not null and exists (select 1 from public.posts where author_id = _me and client_id = _client_id) then
      select id into _id from public.posts where author_id = _me and client_id = _client_id;
      return _id;
    end if;
    raise exception 'already_reposted';
  end;

  for _item in select * from jsonb_array_elements(_media) loop
    insert into public.post_media (post_id, position, kind, path, width, height, size_bytes)
    values (_id, _pos, _item->>'kind', _item->>'path',
            nullif(_item->>'width', '')::int, nullif(_item->>'height', '')::int,
            nullif(_item->>'size', '')::bigint);
    _pos := _pos + 1;
  end loop;

  if _poll is not null then
    _opts := _poll->'options';
    if jsonb_typeof(_opts) <> 'array' or jsonb_array_length(_opts) not between 2 and 10 then
      raise exception 'invalid_poll';
    end if;
    if char_length(trim(coalesce(_poll->>'question', ''))) not between 1 and 200 then
      raise exception 'invalid_poll';
    end if;
    _hours := nullif(_poll->>'closes_in_hours', '')::int;
    if _hours is not null then
      if _hours not between 1 and 720 then raise exception 'invalid_poll'; end if;
      _closes := now() + make_interval(hours => _hours);
    end if;
    insert into public.post_polls (post_id, question, multiple, closes_at)
    values (_id, trim(_poll->>'question'), coalesce((_poll->>'multiple')::boolean, false), _closes);
    _pos := 0;
    for _opt in select jsonb_array_elements_text(_opts) loop
      if char_length(trim(_opt)) not between 1 and 100 then raise exception 'invalid_poll'; end if;
      insert into public.poll_options (post_id, position, text) values (_id, _pos, trim(_opt));
      _pos := _pos + 1;
    end loop;
  end if;

  return _id;
end;
$$;

create or replace function public.edit_post(_id bigint, _body text)
returns void language plpgsql security definer set search_path = public as $$
declare _p public.posts; _text text := trim(coalesce(_body, ''));
begin
  if not public.me_can_post() then raise exception 'account_restricted'; end if;
  select * into _p from public.posts where id = _id and author_id = auth.uid() and deleted_at is null for update;
  if not found then raise exception 'post_not_found'; end if;
  if char_length(_text) > 4000 then raise exception 'body_too_long'; end if;
  if _text = '' and not exists (select 1 from public.post_media where post_id = _id)
     and not _p.has_poll and _p.repost_of is null then
    raise exception 'empty_post';
  end if;
  update public.posts set body = _text, edited_at = now() where id = _id;
end;
$$;

create or replace function public.delete_post(_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.me_not_banned() then raise exception 'account_banned'; end if;
  update public.posts set deleted_at = now(), deleted_by = auth.uid(), body = ''
  where id = _id and author_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'post_not_found'; end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Лайки, опросы
-- ---------------------------------------------------------------------
create or replace function public.post_visible(_post bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.posts p
    where p.id = _post and p.deleted_at is null and not public.viewer_hidden(p.author_id)
  );
$$;
revoke execute on function public.post_visible(bigint) from public, anon, authenticated;

create or replace function public.toggle_post_like(_post bigint)
returns table (liked boolean, like_count bigint)
language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _now boolean;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if not public.post_visible(_post) then raise exception 'post_not_found'; end if;
  if exists (select 1 from public.post_likes where post_id = _post and user_id = _me) then
    delete from public.post_likes where post_id = _post and user_id = _me;
    _now := false;
  else
    insert into public.post_likes (post_id, user_id) values (_post, _me) on conflict do nothing;
    _now := true;
  end if;
  return query select _now, (select count(*) from public.post_likes where post_id = _post);
end;
$$;

create or replace function public.vote_poll(_post bigint, _options bigint[])
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _poll public.post_polls; _n int; _valid int;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if not public.post_visible(_post) then raise exception 'post_not_found'; end if;
  select * into _poll from public.post_polls where post_id = _post;
  if not found then raise exception 'poll_not_found'; end if;
  if _poll.closes_at is not null and _poll.closes_at <= now() then raise exception 'poll_closed'; end if;
  _options := coalesce(_options, '{}');
  _n := coalesce(array_length(_options, 1), 0);
  if _n > 0 and (select count(distinct x) from unnest(_options) x) <> _n then raise exception 'invalid_option'; end if;
  select count(*) into _valid from public.poll_options where post_id = _post and id = any(_options);
  if _valid <> _n then raise exception 'invalid_option'; end if;
  if not _poll.multiple and _n > 1 then raise exception 'invalid_option'; end if;

  delete from public.poll_votes where post_id = _post and user_id = _me;
  insert into public.poll_votes (post_id, user_id, option_id)
  select _post, _me, x from unnest(_options) x;
end;
$$;

-- ---------------------------------------------------------------------
-- Комментарии
-- ---------------------------------------------------------------------
create or replace function public.create_comment(_post bigint, _body text, _parent bigint default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _id bigint; _text text := trim(coalesce(_body, '')); _par public.comments;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if not public.me_can_post() then raise exception 'account_restricted'; end if;
  if not public.post_visible(_post) then raise exception 'post_not_found'; end if;
  if char_length(_text) not between 1 and 1000 then raise exception 'invalid_comment'; end if;
  if (select count(*) from public.comments where author_id = _me and created_at > now() - interval '60 seconds') >= 10 then
    raise exception 'rate_limit_exceeded';
  end if;
  if _parent is not null then
    select * into _par from public.comments where id = _parent and post_id = _post and deleted_at is null;
    if not found then raise exception 'comment_not_found'; end if;
    if _par.parent_id is not null then _parent := _par.parent_id; end if;  -- ответы всегда в одну ветку
    if public.viewer_hidden(_par.author_id) then raise exception 'comment_not_found'; end if;
  end if;
  insert into public.comments (post_id, author_id, parent_id, body) values (_post, _me, _parent, _text) returning id into _id;
  return _id;
end;
$$;

create or replace function public.delete_comment(_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare _c public.comments; _owner uuid;
begin
  if not public.me_not_banned() then raise exception 'account_banned'; end if;
  select * into _c from public.comments where id = _id and deleted_at is null for update;
  if not found then raise exception 'comment_not_found'; end if;
  select author_id into _owner from public.posts where id = _c.post_id;
  if _c.author_id <> auth.uid() and _owner <> auth.uid() then raise exception 'forbidden'; end if;
  update public.comments set deleted_at = now(), deleted_by = auth.uid(), body = '' where id = _id;
end;
$$;

create or replace function public.toggle_comment_like(_comment bigint)
returns table (liked boolean, like_count bigint)
language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _now boolean; _post bigint;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select post_id into _post from public.comments where id = _comment and deleted_at is null;
  if not found or not public.post_visible(_post) then raise exception 'comment_not_found'; end if;
  if exists (select 1 from public.comment_likes where comment_id = _comment and user_id = _me) then
    delete from public.comment_likes where comment_id = _comment and user_id = _me;
    _now := false;
  else
    insert into public.comment_likes (comment_id, user_id) values (_comment, _me) on conflict do nothing;
    _now := true;
  end if;
  return query select _now, (select count(*) from public.comment_likes where comment_id = _comment);
end;
$$;

create or replace function public.post_comments(_post bigint)
returns table (
  id bigint, parent_id bigint, author_id uuid, author_username text, author_name text, author_avatar text,
  author_verified boolean, body text, deleted boolean, created_at timestamptz, like_count bigint, liked boolean
)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not public.me_not_banned() or not public.post_visible(_post) then return; end if;
  return query
  select c.id, c.parent_id, c.author_id, a.username, a.display_name, a.avatar_url, a.is_verified,
         c.body, (c.deleted_at is not null), c.created_at,
         (select count(*) from public.comment_likes cl where cl.comment_id = c.id),
         exists (select 1 from public.comment_likes cl where cl.comment_id = c.id and cl.user_id = auth.uid())
  from public.comments c
  join public.profiles a on a.id = c.author_id
  where c.post_id = _post
    and not public.viewer_hidden(c.author_id)
    and (c.deleted_at is null
         or exists (select 1 from public.comments r where r.parent_id = c.id and r.deleted_at is null))
  order by c.id asc
  limit 300;
end;
$$;

-- ---------------------------------------------------------------------
-- Подписки и публичный профиль
-- ---------------------------------------------------------------------
create or replace function public.follow_user(_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if _uid is null or _uid = auth.uid() or not exists (select 1 from public.profiles where id = _uid and not is_system) then
    raise exception 'invalid_user';
  end if;
  if public.viewer_hidden(_uid) then raise exception 'invalid_user'; end if;
  insert into public.follows (follower_id, followee_id) values (auth.uid(), _uid) on conflict do nothing;
end;
$$;

create or replace function public.unfollow_user(_uid uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.follows where follower_id = auth.uid() and followee_id = _uid;
$$;

create or replace function public.user_public(_uid uuid)
returns table (
  id uuid, username text, display_name text, bio text, avatar_url text, is_verified boolean, is_system boolean,
  created_at timestamptz, followers bigint, following bigint, posts bigint,
  i_follow boolean, follows_me boolean, i_blocked boolean, blocked_me boolean
)
language sql stable security definer set search_path = public as $$
  select p.id, p.username, p.display_name, p.bio, p.avatar_url, p.is_verified, p.is_system, p.created_at,
         (select count(*) from public.follows f where f.followee_id = p.id),
         (select count(*) from public.follows f where f.follower_id = p.id),
         (select count(*) from public.posts x where x.author_id = p.id and x.deleted_at is null),
         exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = p.id),
         exists (select 1 from public.follows f where f.follower_id = p.id and f.followee_id = auth.uid()),
         exists (select 1 from public.blocks b where b.blocker_id = auth.uid() and b.blocked_id = p.id),
         exists (select 1 from public.blocks b where b.blocker_id = p.id and b.blocked_id = auth.uid())
  from public.profiles p
  where p.id = _uid
    and auth.uid() is not null
    and public.me_not_banned()
    and (p.id = auth.uid() or not public.has_active_sanction(p.id, 'ban'));
$$;

-- Блокировка заодно разрывает подписки в обе стороны
create or replace function public.block_user(_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if _uid is null or _uid = auth.uid() or not exists (select 1 from public.profiles where id = _uid and not is_system) then
    raise exception 'invalid_user';
  end if;
  insert into public.blocks (blocker_id, blocked_id) values (auth.uid(), _uid) on conflict do nothing;
  delete from public.follows
  where (follower_id = auth.uid() and followee_id = _uid) or (follower_id = _uid and followee_id = auth.uid());
end;
$$;

-- ---------------------------------------------------------------------
-- Жалобы на посты и комментарии
-- ---------------------------------------------------------------------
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

-- Команда удаляет пост или комментарий (с причиной; автор получает уведомление от бота)
create or replace function public.admin_delete_content(_type text, _id bigint, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _author uuid;
begin
  if not public.has_perm('delete_content') then raise exception 'forbidden'; end if;
  if _reason is null or char_length(trim(_reason)) < 3 then raise exception 'reason_required'; end if;
  if _type = 'post' then
    update public.posts set deleted_at = now(), deleted_by = auth.uid(), body = ''
    where id = _id and deleted_at is null returning author_id into _author;
  elsif _type = 'comment' then
    update public.comments set deleted_at = now(), deleted_by = auth.uid(), body = ''
    where id = _id and deleted_at is null returning author_id into _author;
  else
    raise exception 'invalid_target';
  end if;
  if _author is null then raise exception 'not_found'; end if;
  perform public.audit('delete_' || _type, _author, jsonb_build_object('id', _id, 'reason', _reason));
  perform public.system_send(_author, format(E'Ваш %s удалён модерацией.\nПричина: %s',
    case _type when 'post' then 'пост' else 'комментарий' end, trim(_reason)));
end;
$$;

-- ---------------------------------------------------------------------
-- Хранилище медиа (Supabase Storage): публичное чтение по неугадываемым путям,
-- загрузка и удаление только в свою папку и только если можно писать
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('post-media', 'post-media', true, 52428800,
            array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime'])
    on conflict (id) do nothing;

    execute 'drop policy if exists post_media_insert_own on storage.objects';
    execute $p$create policy post_media_insert_own on storage.objects for insert to authenticated
      with check (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text and public.me_can_post())$p$;
    -- Для удаления через Storage API нужен ещё и select (публичное чтение по URL работает без него)
    execute 'drop policy if exists post_media_select_own on storage.objects';
    execute $p$create policy post_media_select_own on storage.objects for select to authenticated
      using (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
    execute 'drop policy if exists post_media_delete_own on storage.objects';
    execute $p$create policy post_media_delete_own on storage.objects for delete to authenticated
      using (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Права на функции
-- ---------------------------------------------------------------------
do $$
declare _f text;
begin
  foreach _f in array array[
    'confirm_adult()',
    'feed_posts(text,bigint,integer,uuid,bigint)',
    'create_post(text,boolean,jsonb,jsonb,bigint,uuid)', 'edit_post(bigint,text)', 'delete_post(bigint)',
    'toggle_post_like(bigint)', 'vote_poll(bigint,bigint[])',
    'create_comment(bigint,text,bigint)', 'delete_comment(bigint)', 'toggle_comment_like(bigint)', 'post_comments(bigint)',
    'follow_user(uuid)', 'unfollow_user(uuid)', 'user_public(uuid)', 'block_user(uuid)',
    'create_report(text,text,text,text)', 'admin_delete_content(text,bigint,text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', _f);
    execute format('grant execute on function public.%s to authenticated', _f);
  end loop;
end $$;
