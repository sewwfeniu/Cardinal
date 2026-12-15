-- =====================================================================
-- 0007: подарки (с улучшением), коллекционные номера, маркетплейс, рейтинг
-- Всё внутри Cardinal: звёзды не выводятся в реальные деньги.
-- Комиссия маркетплейса сгорает (уходит из обращения).
-- =====================================================================

-- ---------- Новые виды операций в журнале ----------
alter table public.wallet_transactions drop constraint wallet_transactions_kind_check;
alter table public.wallet_transactions add constraint wallet_transactions_kind_check check (kind in (
  'purchase', 'refund', 'exchange_stars_to_crest', 'exchange_crest_to_stars', 'admin_adjust',
  'gift_send', 'gift_upgrade', 'gift_convert', 'market_buy', 'market_sale', 'number_buy'));

-- Приватность рейтинга
alter table public.profiles add column hide_from_leaderboard boolean not null default false;
alter table public.profiles add column collectible_number text;
create unique index profiles_collectible_number_key on public.profiles (collectible_number) where collectible_number is not null;

-- ---------- Каталог подарков ----------
create table public.gift_models (
  id           text primary key check (id ~ '^[a-z0-9_]{2,24}$'),
  name         text not null check (char_length(name) between 1 and 40),
  price_stars  int  not null check (price_stars between 1 and 1000000),
  upgrade_cost int  not null check (upgrade_cost between 1 and 1000000),
  total_supply int  check (total_supply is null or total_supply > 0),
  minted       int  not null default 0 check (minted >= 0),
  is_active    boolean not null default true,
  sort         int  not null default 0
);
alter table public.gift_models enable row level security;
create policy gift_models_select on public.gift_models for select to authenticated using (true);
revoke all on public.gift_models from anon, public;
revoke insert, update, delete on public.gift_models from authenticated;
grant select on public.gift_models to authenticated;

insert into public.gift_models (id, name, price_stars, upgrade_cost, total_supply, sort) values
  ('heart',  'Сердце',   50,  100, null, 1),
  ('star',   'Звезда',   100, 150, null, 2),
  ('rose',   'Роза',     150, 200, null, 3),
  ('cake',   'Торт',     250, 250, null, 4),
  ('rocket', 'Ракета',   500, 400, null, 5),
  ('gem',    'Кристалл', 1000, 700, 5000, 6),
  ('crown',  'Корона',   2500, 1500, 1000, 7),
  ('phoenix','Феникс',   10000, 5000, 100, 8);

-- ---------- Подарки пользователей ----------
create table public.gifts (
  id           bigint generated always as identity primary key,
  model_id     text not null references public.gift_models(id),
  serial       int  not null,                       -- порядковый номер в рамках модели
  owner_id     uuid not null references auth.users(id) on delete cascade,
  sender_id    uuid references auth.users(id) on delete set null,
  hide_sender  boolean not null default false,
  message      text check (message is null or char_length(message) <= 200),
  hidden       boolean not null default false,      -- владелец скрыл в профиле
  pinned       boolean not null default false,
  -- улучшение
  upgraded_at  timestamptz,
  backdrop     text,
  pattern      text,
  rarity       text check (rarity in ('common', 'rare', 'epic', 'legendary')),
  -- маркетплейс
  listed_price bigint check (listed_price is null or listed_price >= 10),
  created_at   timestamptz not null default now(),
  unique (model_id, serial),
  check ((upgraded_at is null) = (backdrop is null)),
  check (upgraded_at is not null or listed_price is null or true)
);
create index gifts_owner_idx  on public.gifts (owner_id, id desc);
create index gifts_listed_idx on public.gifts (listed_price) where listed_price is not null;
alter table public.gifts enable row level security;
revoke all on public.gifts from anon, public;
revoke insert, update, delete on public.gifts from authenticated;
-- прямого чтения нет: только через функции (учёт скрытия отправителя и видимости)

create table public.gift_events (
  id         bigint generated always as identity primary key,
  gift_id    bigint not null references public.gifts(id) on delete cascade,
  kind       text not null check (kind in ('sent', 'upgraded', 'sold', 'converted')),
  from_user  uuid,
  to_user    uuid,
  price      bigint,
  created_at timestamptz not null default now()
);
create index gift_events_gift_idx on public.gift_events (gift_id, id);
alter table public.gift_events enable row level security;
revoke all on public.gift_events from anon, public, authenticated;

-- ---------- Внутренний кошелёк ----------
create or replace function public._wallet_take(_uid uuid, _amount bigint, _kind text, _ref text)
returns void language plpgsql security definer set search_path = public as $$
declare _w public.wallets;
begin
  insert into public.wallets (user_id) values (_uid) on conflict do nothing;
  select * into _w from public.wallets where user_id = _uid for update;
  if _w.stars < _amount then raise exception 'insufficient_funds'; end if;
  update public.wallets set stars = stars - _amount, updated_at = now() where user_id = _uid returning * into _w;
  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
  values (_uid, _kind, 'stars', -_amount, _w.stars, _ref);
end;
$$;
create or replace function public._wallet_give(_uid uuid, _amount bigint, _kind text, _ref text)
returns void language plpgsql security definer set search_path = public as $$
declare _w public.wallets;
begin
  insert into public.wallets (user_id) values (_uid) on conflict do nothing;
  select * into _w from public.wallets where user_id = _uid for update;
  update public.wallets set stars = stars + _amount, updated_at = now() where user_id = _uid returning * into _w;
  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
  values (_uid, _kind, 'stars', _amount, _w.stars, _ref);
end;
$$;
revoke execute on function public._wallet_take(uuid, bigint, text, text) from public, anon, authenticated;
revoke execute on function public._wallet_give(uuid, bigint, text, text) from public, anon, authenticated;

-- Нельзя дарить/торговать с тем, кто тебя заблокировал (и наоборот)
create or replace function public._blocked_between(_a uuid, _b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.blocks
                 where (blocker_id = _a and blocked_id = _b) or (blocker_id = _b and blocked_id = _a));
$$;
revoke execute on function public._blocked_between(uuid, uuid) from public, anon, authenticated;

-- ---------- Отправка подарка ----------
create or replace function public.send_gift(_to uuid, _model text, _message text default null, _hide_sender boolean default false)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _m  public.gift_models;
  _id bigint;
  _name text;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if _to is null or _to = _me or _to = public.sys_id() then raise exception 'invalid_recipient'; end if;
  if not exists (select 1 from public.profiles where id = _to) then raise exception 'user_not_found'; end if;
  if public.has_active_sanction(_to, 'ban') then raise exception 'user_not_found'; end if;
  if public._blocked_between(_me, _to) then raise exception 'blocked'; end if;
  _message := nullif(btrim(coalesce(_message, '')), '');
  if _message is not null and char_length(_message) > 200 then raise exception 'message_too_long'; end if;

  select * into _m from public.gift_models where id = _model for update;
  if not found or not _m.is_active then raise exception 'gift_not_found'; end if;
  if _m.total_supply is not null and _m.minted >= _m.total_supply then raise exception 'sold_out'; end if;

  perform public._wallet_take(_me, _m.price_stars, 'gift_send', _model);
  update public.gift_models set minted = minted + 1 where id = _model;

  insert into public.gifts (model_id, serial, owner_id, sender_id, hide_sender, message)
  values (_model, _m.minted + 1, _to, _me, coalesce(_hide_sender, false), _message)
  returning id into _id;
  insert into public.gift_events (gift_id, kind, from_user, to_user, price) values (_id, 'sent', _me, _to, _m.price_stars);

  select display_name into _name from public.profiles where id = _me;
  perform public.system_send(_to, case when coalesce(_hide_sender, false)
    then 'Вам подарили «' || _m.name || '» от скрытого отправителя. Он в вашем профиле.'
    else 'Вам подарили «' || _m.name || '»: ' || coalesce(_name, 'пользователь') || '. Он в вашем профиле.' end);
  return _id;
end;
$$;

-- ---------- Улучшение подарка: уникальные фон, узор, редкость ----------
create or replace function public.upgrade_gift(_gift bigint)
returns public.gifts language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _g  public.gifts;
  _m  public.gift_models;
  _r  double precision := random();
  _rarity text;
  _backs text[];
  _pats  text[] := array['dots','rings','waves','sparks','grid','petals','stripes','rays'];
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _g from public.gifts where id = _gift for update;
  if not found or _g.owner_id <> _me then raise exception 'gift_not_found'; end if;
  if _g.upgraded_at is not null then raise exception 'already_upgraded'; end if;
  if _g.listed_price is not null then raise exception 'gift_listed'; end if;
  select * into _m from public.gift_models where id = _g.model_id;

  perform public._wallet_take(_me, _m.upgrade_cost, 'gift_upgrade', _g.id::text);

  _rarity := case when _r < 0.60 then 'common' when _r < 0.88 then 'rare' when _r < 0.98 then 'epic' else 'legendary' end;
  _backs := case _rarity
    when 'common'    then array['sky','mint','peach','lilac','sand','rose']
    when 'rare'      then array['ocean','forest','amber','berry']
    when 'epic'      then array['dusk','aurora','ember']
    else                  array['obsidian','pearl'] end;

  update public.gifts
  set upgraded_at = now(), rarity = _rarity,
      backdrop = _backs[1 + floor(random() * array_length(_backs, 1))::int],
      pattern  = _pats[1 + floor(random() * array_length(_pats, 1))::int]
  where id = _g.id returning * into _g;
  insert into public.gift_events (gift_id, kind, from_user, to_user, price) values (_g.id, 'upgraded', _me, _me, _m.upgrade_cost);
  return _g;
end;
$$;

-- ---------- Обмен неулучшенного подарка на звёзды (70 %) ----------
create or replace function public.convert_gift(_gift bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _g  public.gifts;
  _m  public.gift_models;
  _back bigint;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _g from public.gifts where id = _gift for update;
  if not found or _g.owner_id <> _me then raise exception 'gift_not_found'; end if;
  if _g.upgraded_at is not null then raise exception 'already_upgraded'; end if;
  if _g.listed_price is not null then raise exception 'gift_listed'; end if;
  select * into _m from public.gift_models where id = _g.model_id;
  _back := floor(_m.price_stars * 0.7);
  insert into public.gift_events (gift_id, kind, from_user, price) values (_g.id, 'converted', _me, _back);
  delete from public.gifts where id = _g.id;
  perform public._wallet_give(_me, _back, 'gift_convert', _g.id::text);
  return _back;
end;
$$;

-- ---------- Управление: скрыть, закрепить ----------
create or replace function public.gift_set_flags(_gift bigint, _hidden boolean, _pinned boolean)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid();
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if (select count(*) from public.gifts where owner_id = _me and pinned and id <> _gift) >= 6 and _pinned then
    raise exception 'too_many_pinned';
  end if;
  update public.gifts set hidden = coalesce(_hidden, hidden), pinned = coalesce(_pinned, pinned) and not coalesce(_hidden, hidden)
  where id = _gift and owner_id = _me;
  if not found then raise exception 'gift_not_found'; end if;
end;
$$;

-- ---------- Просмотр ----------
create or replace function public.gift_list(_where_owner uuid, _only_listed boolean, _model text, _limit int)
returns table (
  id bigint, model_id text, model_name text, serial int, total_supply int, owner_id uuid,
  sender_id uuid, sender_name text, hide_sender boolean, message text, hidden boolean, pinned boolean,
  upgraded boolean, backdrop text, pattern text, rarity text, listed_price bigint,
  base_price int, upgrade_cost int, created_at timestamptz, owner_username text, owner_name text
) language sql stable security definer set search_path = public as $$
  select g.id, g.model_id, m.name, g.serial, m.total_supply, g.owner_id,
         case when g.hide_sender and auth.uid() is distinct from g.sender_id then null else g.sender_id end,
         case when g.hide_sender and auth.uid() is distinct from g.sender_id then null else sp.display_name end,
         g.hide_sender,
         case when auth.uid() = g.owner_id or auth.uid() = g.sender_id then g.message else null end,
         g.hidden, g.pinned, g.upgraded_at is not null, g.backdrop, g.pattern, g.rarity, g.listed_price,
         m.price_stars, m.upgrade_cost, g.created_at, op.username, op.display_name
  from public.gifts g
  join public.gift_models m on m.id = g.model_id
  join public.profiles op on op.id = g.owner_id
  left join public.profiles sp on sp.id = g.sender_id
  where (_where_owner is null or g.owner_id = _where_owner)
    and (not _only_listed or g.listed_price is not null)
    and (_model is null or g.model_id = _model)
    and (g.owner_id = auth.uid() or not g.hidden)
  order by case when _only_listed then g.listed_price end asc,
           g.pinned desc, g.id desc
  limit least(coalesce(_limit, 100), 200)
$$;
revoke execute on function public.gift_list(uuid, boolean, text, int) from public, anon;
grant execute on function public.gift_list(uuid, boolean, text, int) to authenticated;


-- ---------- Маркетплейс подарков ----------
-- Только улучшенные (уникальные) подарки. Комиссия 10 % сгорает.
create or replace function public.gift_list_for_sale(_gift bigint, _price bigint)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _g public.gifts;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if _price is null or _price < 10 or _price > 100000000 then raise exception 'invalid_price'; end if;
  select * into _g from public.gifts where id = _gift for update;
  if not found or _g.owner_id <> _me then raise exception 'gift_not_found'; end if;
  if _g.upgraded_at is null then raise exception 'upgrade_required'; end if;
  update public.gifts set listed_price = _price, pinned = false where id = _gift;
end;
$$;

create or replace function public.gift_unlist(_gift bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.gifts set listed_price = null where id = _gift and owner_id = auth.uid();
  if not found then raise exception 'gift_not_found'; end if;
end;
$$;

create or replace function public.gift_buy(_gift bigint, _max_price bigint)
returns void language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _g  public.gifts;
  _fee bigint;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _g from public.gifts where id = _gift for update;
  if not found or _g.listed_price is null then raise exception 'not_for_sale'; end if;
  if _g.owner_id = _me then raise exception 'own_item'; end if;
  if _max_price is null or _g.listed_price > _max_price then raise exception 'price_changed'; end if;
  if public._blocked_between(_me, _g.owner_id) then raise exception 'blocked'; end if;
  perform public.assert_active(_g.owner_id);

  _fee := ceil(_g.listed_price * 0.10);
  perform public._wallet_take(_me, _g.listed_price, 'market_buy', _g.id::text);
  perform public._wallet_give(_g.owner_id, _g.listed_price - _fee, 'market_sale', _g.id::text);
  insert into public.gift_events (gift_id, kind, from_user, to_user, price) values (_g.id, 'sold', _g.owner_id, _me, _g.listed_price);
  update public.gifts set owner_id = _me, listed_price = null, pinned = false, hidden = false where id = _g.id;
  perform public.system_send(_g.owner_id, 'Ваш подарок куплен за ' || _g.listed_price || ' звёзд (комиссия ' || _fee || '). Вам зачислено ' || (_g.listed_price - _fee) || '.');
end;
$$;

create or replace function public.gift_history(_gift bigint)
returns table (kind text, from_name text, to_name text, price bigint, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select e.kind,
         case when g.hide_sender and e.kind = 'sent' and auth.uid() is distinct from e.from_user then null else fp.display_name end,
         tp.display_name, e.price, e.created_at
  from public.gift_events e
  join public.gifts g on g.id = e.gift_id
  left join public.profiles fp on fp.id = e.from_user
  left join public.profiles tp on tp.id = e.to_user
  where e.gift_id = _gift and auth.uid() is not null
    and (g.upgraded_at is not null or g.owner_id = auth.uid())
  order by e.id
$$;

-- ---------- Коллекционные номера ----------
create table public.collectible_numbers (
  num          text primary key check (num ~ '^[0-9]{3,8}$'),
  owner_id     uuid references auth.users(id) on delete set null,   -- null = принадлежит Cardinal
  list_price   bigint check (list_price is null or list_price >= 10),
  created_at   timestamptz not null default now()
);
create index numbers_owner_idx on public.collectible_numbers (owner_id);
alter table public.collectible_numbers enable row level security;
revoke all on public.collectible_numbers from anon, public, authenticated;

-- Цена «от Cardinal» зависит от красоты и длины номера
create or replace function public.number_base_price(_n text)
returns bigint language plpgsql immutable as $$
declare _len int := char_length(_n); _base bigint; _mult numeric := 1;
begin
  _base := case _len when 3 then 50000 when 4 then 10000 when 5 then 2000 when 6 then 500 else 100 end;
  if _n ~ '^(\d)\1+$' then _mult := 5;                                   -- 7777
  elsif _n ~ '^(\d\d)\1+$' or _n ~ '^(\d\d\d)\1$' then _mult := 3;      -- 1212
  elsif _n in ('123','1234','12345','123456','1337','1000','10000','100000') then _mult := 4;
  elsif _n ~ '^\d*(000|00)$' then _mult := 2;
  end if;
  return ceil(_base * _mult);
end;
$$;

create or replace function public.admin_mint_numbers(_nums text[])
returns int language plpgsql security definer set search_path = public as $$
declare _n text; _c int := 0;
begin
  if not public.has_role('admin') then raise exception 'forbidden'; end if;
  foreach _n in array _nums loop
    insert into public.collectible_numbers (num) values (_n) on conflict do nothing;
    if found then _c := _c + 1; end if;
  end loop;
  insert into public.audit_log (actor_id, action, details) values (auth.uid(), 'mint_numbers', jsonb_build_object('count', _c));
  return _c;
end;
$$;

-- Стартовый набор
insert into public.collectible_numbers (num)
select x from unnest(array['777','888','999','100','500','1000','1337','2024','7777','8888','9999','1234','12345','10000','55555','777777','123456','100000','420','2025']) x
on conflict do nothing;

create or replace function public.number_market(_q text default null, _only_mine boolean default false)
returns table (num text, price bigint, owner_id uuid, owner_name text, owner_username text, from_cardinal boolean, mine boolean, active boolean)
language sql stable security definer set search_path = public as $$
  select n.num,
         case when n.owner_id is null then public.number_base_price(n.num) else n.list_price end,
         n.owner_id, p.display_name, p.username, n.owner_id is null, n.owner_id = auth.uid(),
         exists (select 1 from public.profiles me where me.id = auth.uid() and me.collectible_number = n.num)
  from public.collectible_numbers n
  left join public.profiles p on p.id = n.owner_id
  where auth.uid() is not null
    and (case when _only_mine then n.owner_id = auth.uid()
              else (n.owner_id is null or n.list_price is not null or n.owner_id = auth.uid()) end)
    and (_q is null or _q = '' or n.num like regexp_replace(_q, '[^0-9]', '', 'g') || '%')
  order by (n.owner_id = auth.uid()) desc nulls last, char_length(n.num), n.num
  limit 200
$$;

create or replace function public.number_buy(_num text, _max_price bigint)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _n public.collectible_numbers; _price bigint; _fee bigint;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _n from public.collectible_numbers where num = _num for update;
  if not found then raise exception 'number_not_found'; end if;
  if _n.owner_id = _me then raise exception 'own_item'; end if;
  _price := case when _n.owner_id is null then public.number_base_price(_num) else _n.list_price end;
  if _price is null then raise exception 'not_for_sale'; end if;
  if _max_price is null or _price > _max_price then raise exception 'price_changed'; end if;

  perform public._wallet_take(_me, _price, 'number_buy', _num);
  if _n.owner_id is not null then
    _fee := ceil(_price * 0.10);
    perform public._wallet_give(_n.owner_id, _price - _fee, 'market_sale', 'number:' || _num);
    update public.profiles set collectible_number = null where id = _n.owner_id and collectible_number = _num;
    perform public.system_send(_n.owner_id, 'Ваш номер ' || _num || ' куплен за ' || _price || ' звёзд. Вам зачислено ' || (_price - _fee) || '.');
  end if;
  update public.collectible_numbers set owner_id = _me, list_price = null where num = _num;
end;
$$;

create or replace function public.number_set_price(_num text, _price bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if _price is not null and (_price < 10 or _price > 100000000) then raise exception 'invalid_price'; end if;
  update public.collectible_numbers set list_price = _price where num = _num and owner_id = auth.uid();
  if not found then raise exception 'number_not_found'; end if;
  if _price is not null then
    update public.profiles set collectible_number = null where id = auth.uid() and collectible_number = _num;
  end if;
end;
$$;

-- Показать свой номер в профиле (или убрать: _num = null)
create or replace function public.number_set_active(_num text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if _num is null then
    update public.profiles set collectible_number = null where id = auth.uid();
    return;
  end if;
  if not exists (select 1 from public.collectible_numbers where num = _num and owner_id = auth.uid() and list_price is null) then
    raise exception 'number_not_found';
  end if;
  update public.profiles set collectible_number = _num where id = auth.uid();
end;
$$;

-- ---------- Рейтинг ----------
-- Показываем только тех, кто не скрылся. Балансов кошельков не раскрываем.
create or replace function public.leaderboard(_kind text)
returns table (rank bigint, user_id uuid, display_name text, username text, avatar_url text, is_verified boolean, score bigint, me boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if _kind not in ('collection', 'generous', 'rare') then raise exception 'invalid_kind'; end if;
  return query
  with s as (
    select p.id as uid,
      case _kind
        when 'collection' then (select coalesce(sum(m.price_stars + case when g.upgraded_at is not null then m.upgrade_cost else 0 end), 0)
                                from public.gifts g join public.gift_models m on m.id = g.model_id where g.owner_id = p.id)
        when 'generous'   then (select coalesce(sum(m.price_stars), 0)
                                from public.gifts g join public.gift_models m on m.id = g.model_id
                                where g.sender_id = p.id and not g.hide_sender)
        else                   (select coalesce(sum(case g.rarity when 'legendary' then 50 when 'epic' then 10 when 'rare' then 3 else 1 end), 0)
                                from public.gifts g where g.owner_id = p.id and g.upgraded_at is not null)
      end::bigint as sc
    from public.profiles p
    where not p.hide_from_leaderboard and p.id <> public.sys_id()
      and not public.has_active_sanction(p.id, 'ban')
  ), r as (
    select row_number() over (order by sc desc, uid) as rk, uid, sc from s where sc > 0
  )
  select r.rk, r.uid, p.display_name, p.username, p.avatar_url, p.is_verified, r.sc, r.uid = auth.uid()
  from r join public.profiles p on p.id = r.uid
  where r.rk <= 50 or r.uid = auth.uid()
  order by r.rk;
end;
$$;

create or replace function public.set_leaderboard_hidden(_hidden boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.profiles set hide_from_leaderboard = coalesce(_hidden, false) where id = auth.uid();
end;
$$;

-- ---------- Права на функции ----------
do $$
declare _f text;
begin
  foreach _f in array array[
    'send_gift(uuid,text,text,boolean)', 'upgrade_gift(bigint)', 'convert_gift(bigint)',
    'gift_set_flags(bigint,boolean,boolean)', 'gift_list_for_sale(bigint,bigint)', 'gift_unlist(bigint)',
    'gift_buy(bigint,bigint)', 'gift_history(bigint)', 'admin_mint_numbers(text[])',
    'number_market(text,boolean)', 'number_buy(text,bigint)', 'number_set_price(text,bigint)',
    'number_set_active(text)', 'leaderboard(text)', 'set_leaderboard_hidden(boolean)', 'number_base_price(text)']
  loop
    execute format('revoke execute on function public.%s from public, anon', _f);
    execute format('grant execute on function public.%s to authenticated', _f);
  end loop;
end $$;

-- Номер, который пользователь показывает в профиле (виден всем)
create or replace function public.profile_number(_uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select collectible_number from public.profiles where id = _uid and auth.uid() is not null
$$;
revoke execute on function public.profile_number(uuid) from public, anon;
grant execute on function public.profile_number(uuid) to authenticated;
