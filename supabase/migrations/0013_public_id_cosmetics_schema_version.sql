-- =====================================================================
-- 0013: числовой публичный ID, рамки аватара и темы профиля за crest,
--       версия схемы (чтобы приложение точно говорило, чего не хватает)
-- =====================================================================

-- ---------- Версия схемы ----------
create or replace function public.schema_version() returns int language sql immutable as $$ select 13 $$;
grant execute on function public.schema_version() to anon, authenticated;

-- ---------- Публичный числовой ID (как в Telegram). Неизменяемый. ----------
create sequence public.public_id_seq start 100000001;
alter table public.profiles add column public_id bigint;
update public.profiles set public_id = nextval('public.public_id_seq') where public_id is null and not is_system;
update public.profiles set public_id = 0 where is_system and id = public.sys_id();
update public.profiles set public_id = 1 where id = public.support_id();
alter table public.profiles alter column public_id set default nextval('public.public_id_seq');
alter table public.profiles add constraint profiles_public_id_key unique (public_id);

-- ID нельзя менять: ни пользователю, ни через API
create or replace function public.profiles_public_id_guard() returns trigger language plpgsql as $$
begin
  if new.public_id is distinct from old.public_id and current_user in ('authenticated', 'anon') then
    raise exception 'public_id_immutable';
  end if;
  return new;
end;
$$;
create trigger profiles_public_id_guard_trg before update on public.profiles
  for each row execute function public.profiles_public_id_guard();

-- ---------- Косметика: рамки и темы профиля ----------
create table public.cosmetics (
  id          text primary key,
  kind        text not null check (kind in ('frame', 'theme')),
  name        text not null,
  descr       text not null default '',
  price_crest numeric(20, 6) not null check (price_crest >= 0),
  sort        int not null default 0,
  is_active   boolean not null default true
);
create table public.user_cosmetics (
  user_id     uuid not null references auth.users(id) on delete cascade,
  cosmetic_id text not null references public.cosmetics(id),
  acquired_at timestamptz not null default now(),
  primary key (user_id, cosmetic_id)
);
alter table public.cosmetics enable row level security;
alter table public.user_cosmetics enable row level security;
create policy cosmetics_read on public.cosmetics for select to authenticated using (is_active);
create policy user_cosmetics_own on public.user_cosmetics for select to authenticated using (user_id = auth.uid());
revoke all on public.cosmetics, public.user_cosmetics from anon, public;
revoke insert, update, delete on public.cosmetics, public.user_cosmetics from authenticated;
grant select on public.cosmetics, public.user_cosmetics to authenticated;

alter table public.profiles add column frame_id text references public.cosmetics(id);
alter table public.profiles add column theme_id text references public.cosmetics(id);

insert into public.cosmetics (id, kind, name, descr, price_crest, sort) values
  ('frame_silver',  'frame', 'Серебро',        'Тонкое серебряное кольцо', 0.1, 1),
  ('frame_gold',    'frame', 'Золото',         'Классическое золотое кольцо', 0.2, 2),
  ('frame_emerald', 'frame', 'Изумруд',        'Глубокий зелёный', 0.4, 3),
  ('frame_dawn',    'frame', 'Рассвет',        'Тёплый градиент', 0.5, 4),
  ('frame_aurora',  'frame', 'Аврора',         'Переливается медленно', 1, 5),
  ('frame_rainbow', 'frame', 'Радуга',         'Мягкая радужная рамка', 2, 6),
  ('frame_obsidian','frame', 'Обсидиан',       'Чёрная с золотым краем', 2, 7),
  ('frame_royal',   'frame', 'Корона',         'Золото с каменьями', 3, 8),
  ('frame_holo',    'frame', 'Голограмма',     'Живой перламутр', 4, 9),
  ('theme_dusk',    'theme', 'Сумерки',        'Мягкий фиолетово-синий', 0.3, 1),
  ('theme_mint',    'theme', 'Мята',           'Свежий зелёный', 0.3, 2),
  ('theme_peach',   'theme', 'Персик',         'Тёплый розовый', 0.3, 3),
  ('theme_graphite','theme', 'Графит',         'Строгий тёмный', 0.5, 4),
  ('theme_sunrise', 'theme', 'Восход',         'Золото и розовый', 0.8, 5),
  ('theme_ocean',   'theme', 'Океан',          'Глубокий синий', 0.8, 6),
  ('theme_sakura',  'theme', 'Сакура',         'Цветущая вишня', 1.2, 7),
  ('theme_rainbow', 'theme', 'Радужные облака','Нежная радуга', 2, 8),
  ('theme_marble',  'theme', 'Мрамор',         'Белый камень с золотой жилой', 1.5, 9),
  ('theme_cosmos',  'theme', 'Космос',         'Звёздное небо', 2.5, 10);

create or replace function public.cosmetics_list(_kind text)
returns table (id text, name text, descr text, price_crest numeric, owned boolean, active boolean)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.descr, c.price_crest,
         exists (select 1 from public.user_cosmetics u where u.user_id = auth.uid() and u.cosmetic_id = c.id),
         (select (c.kind = 'frame' and p.frame_id = c.id) or (c.kind = 'theme' and p.theme_id = c.id) from public.profiles p where p.id = auth.uid())
  from public.cosmetics c
  where c.is_active and c.kind = _kind and auth.uid() is not null
  order by c.sort
$$;

create or replace function public.buy_cosmetic(_id text)
returns void language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _c  public.cosmetics;
  _w  public.wallets;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _c from public.cosmetics where id = _id and is_active;
  if not found then raise exception 'design_not_found'; end if;
  if exists (select 1 from public.user_cosmetics where user_id = _me and cosmetic_id = _id) then raise exception 'already_owned'; end if;
  insert into public.wallets (user_id) values (_me) on conflict do nothing;
  select * into _w from public.wallets where user_id = _me for update;
  if _w.crest < _c.price_crest then raise exception 'insufficient_funds'; end if;
  update public.wallets set crest = crest - _c.price_crest, updated_at = now() where user_id = _me returning * into _w;
  insert into public.user_cosmetics (user_id, cosmetic_id) values (_me, _id);
  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
  values (_me, 'design_buy', 'crest', - _c.price_crest, _w.crest, _id);
  if _c.kind = 'frame' then update public.profiles set frame_id = _id where id = _me;
  else update public.profiles set theme_id = _id where id = _me; end if;
end;
$$;

-- Применить купленное или снять (_id = null)
create or replace function public.set_cosmetic(_kind text, _id text)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid();
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if _kind not in ('frame', 'theme') then raise exception 'design_not_found'; end if;
  if _id is not null then
    if not exists (select 1 from public.cosmetics where id = _id and kind = _kind and is_active) then raise exception 'design_not_found'; end if;
    if not exists (select 1 from public.user_cosmetics where user_id = _me and cosmetic_id = _id) then raise exception 'design_not_owned'; end if;
  end if;
  if _kind = 'frame' then update public.profiles set frame_id = _id where id = _me;
  else update public.profiles set theme_id = _id where id = _me; end if;
end;
$$;

-- ---------- user_badges: рамка и тема ----------
drop function if exists public.user_badges(uuid[]);
create function public.user_badges(_uids uuid[])
returns table (user_id uuid, verified boolean, style text, major boolean, st_model text, st_name text, st_serial int,
               st_variant text, st_backdrop text, st_pattern text, st_rarity text, frame text, theme text)
language sql stable security definer set search_path = public as $$
  select p.id,
         (p.is_verified or c.is_creator) and not p.hide_verified,
         case when c.is_creator then 'black' else p.verified_style end,
         (p.major or c.is_creator) and not p.hide_major,
         g.model_id, m.name, g.serial, g.variant, g.backdrop, g.pattern, g.rarity,
         p.frame_id, p.theme_id
  from public.profiles p
  cross join lateral (select exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'creator') as is_creator) c
  left join public.gifts g on g.id = p.status_gift_id
  left join public.gift_models m on m.id = g.model_id
  where auth.uid() is not null and p.id = any (_uids)
  limit 300
$$;

-- ---------- user_public: числовой ID ----------
drop function if exists public.user_public(uuid);
create function public.user_public(_uid uuid)
returns table (
  id uuid, username text, display_name text, bio text, avatar_url text, is_verified boolean, is_system boolean,
  created_at timestamptz, followers bigint, following bigint, posts bigint,
  i_follow boolean, follows_me boolean, i_blocked boolean, blocked_me boolean, banner_url text, public_id bigint
)
language sql stable security definer set search_path = public as $$
  select p.id, p.username, p.display_name, p.bio, p.avatar_url, p.is_verified, p.is_system, p.created_at,
         (select count(*) from public.follows f where f.followee_id = p.id),
         (select count(*) from public.follows f where f.follower_id = p.id),
         (select count(*) from public.posts x where x.author_id = p.id and x.deleted_at is null),
         exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = p.id),
         exists (select 1 from public.follows f where f.follower_id = p.id and f.followee_id = auth.uid()),
         exists (select 1 from public.blocks b where b.blocker_id = auth.uid() and b.blocked_id = p.id),
         exists (select 1 from public.blocks b where b.blocker_id = p.id and b.blocked_id = auth.uid()),
         p.banner_url, p.public_id
  from public.profiles p
  where p.id = _uid
    and auth.uid() is not null
    and public.me_not_banned()
    and (p.id = auth.uid() or not public.has_active_sanction(p.id, 'ban'));
$$;

revoke execute on function public.user_badges(uuid[]), public.user_public(uuid), public.cosmetics_list(text),
  public.buy_cosmetic(text), public.set_cosmetic(text, text) from public, anon;
grant execute on function public.user_badges(uuid[]), public.user_public(uuid), public.cosmetics_list(text),
  public.buy_cosmetic(text), public.set_cosmetic(text, text) to authenticated;
