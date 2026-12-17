-- =====================================================================
-- 0009: переводы crest, значки (галочки + подарок-статус), атрибуты и передача подарков,
--       рейтинг, ответы на сообщения
-- =====================================================================

-- ---------- Журнал операций ----------
alter table public.wallet_transactions drop constraint wallet_transactions_kind_check;
alter table public.wallet_transactions add constraint wallet_transactions_kind_check check (kind in (
  'purchase', 'refund', 'exchange_stars_to_crest', 'exchange_crest_to_stars', 'admin_adjust',
  'gift_send', 'gift_upgrade', 'gift_convert', 'market_buy', 'market_sale', 'number_buy',
  'crest_send', 'crest_receive', 'gift_transfer'));

-- ---------- Перевод crest другому пользователю ----------
-- Комиссия 3% (минимум 0.001), сгорает. Отправитель платит сумму целиком, получатель получает сумму минус комиссия.
create or replace function public.crest_transfer_fee(_amount numeric)
returns numeric language sql immutable as $$
  select greatest(0.001::numeric, ceil(_amount * 0.03 * 1000) / 1000)
$$;

create or replace function public.send_crest(_to uuid, _amount numeric)
returns numeric language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _fee numeric(20, 6);
  _got numeric(20, 6);
  _wme public.wallets;
  _wto public.wallets;
  _name text;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if _to is null or _to = _me or _to = public.sys_id() then raise exception 'invalid_recipient'; end if;
  if not exists (select 1 from public.profiles where id = _to) or public.has_active_sanction(_to, 'ban') then
    raise exception 'user_not_found';
  end if;
  if public._blocked_between(_me, _to) then raise exception 'blocked'; end if;
  if _amount is null or _amount < 0.01 or _amount > 1000000 or _amount <> round(_amount, 3) then
    raise exception 'invalid_amount';
  end if;
  if (select count(*) from public.wallet_transactions
      where user_id = _me and kind = 'crest_send' and created_at > now() - interval '1 minute') >= 10 then
    raise exception 'rate_limited';
  end if;
  _fee := public.crest_transfer_fee(_amount);
  _got := _amount - _fee;

  insert into public.wallets (user_id) values (_me) on conflict do nothing;
  insert into public.wallets (user_id) values (_to) on conflict do nothing;
  -- блокировка кошельков всегда в одном порядке, чтобы два встречных перевода не зависли
  perform 1 from public.wallets where user_id in (_me, _to) order by user_id for update;
  select * into _wme from public.wallets where user_id = _me;
  if _wme.crest < _amount then raise exception 'insufficient_funds'; end if;

  update public.wallets set crest = crest - _amount, updated_at = now() where user_id = _me returning * into _wme;
  update public.wallets set crest = crest + _got,    updated_at = now() where user_id = _to returning * into _wto;
  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
  values (_me, 'crest_send', 'crest', -_amount, _wme.crest, _to::text),
         (_to, 'crest_receive', 'crest', _got, _wto.crest, _me::text);

  select display_name into _name from public.profiles where id = _me;
  perform public.system_send(_to, 'Вам перевели ' || trim(trailing '.' from trim(trailing '0' from _got::text))
    || ' crest от ' || coalesce(_name, 'пользователя') || '.');
  return _got;
end;
$$;

-- ---------- Значки: цвет галочки и подарок-статус ----------
alter table public.profiles add column verified_style text not null default 'blue' check (verified_style in ('blue', 'black', 'gold'));
alter table public.profiles add column status_gift_id bigint references public.gifts(id) on delete set null;

-- Атрибуты улучшенного подарка (с редкостью в промилле)
alter table public.gifts add column variant text;
alter table public.gifts add column variant_pm int;
alter table public.gifts add column backdrop_pm int;
alter table public.gifts add column pattern_pm int;
alter table public.gifts add column penalized boolean not null default false;

alter table public.gift_events drop constraint gift_events_kind_check;
alter table public.gift_events add constraint gift_events_kind_check check (kind in ('sent', 'upgraded', 'sold', 'converted', 'transferred'));

-- Сменился владелец или подарок выставлен на продажу: подарок-статус снимается
create or replace function public._gift_status_clear()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is distinct from old.owner_id or new.listed_price is not null then
    update public.profiles set status_gift_id = null where status_gift_id = new.id;
  end if;
  return new;
end;
$$;
create trigger gifts_status_clear after update of owner_id, listed_price on public.gifts
  for each row execute function public._gift_status_clear();

create or replace function public.set_status_gift(_gift bigint)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _g public.gifts;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if _gift is null then
    update public.profiles set status_gift_id = null where id = _me;
    return;
  end if;
  select * into _g from public.gifts where id = _gift and owner_id = _me for update;
  if not found then raise exception 'gift_not_found'; end if;
  if _g.upgraded_at is null then raise exception 'upgrade_required'; end if;
  if _g.listed_price is not null then raise exception 'gift_listed'; end if;
  update public.gifts set hidden = false where id = _gift;
  update public.profiles set status_gift_id = _gift where id = _me;
end;
$$;

-- Значки пачкой: галочка (цвет) + подарок-статус для списка пользователей
create or replace function public.user_badges(_uids uuid[])
returns table (user_id uuid, verified boolean, style text, st_model text, st_name text, st_serial int,
               st_variant text, st_backdrop text, st_pattern text, st_rarity text)
language sql stable security definer set search_path = public as $$
  select p.id,
         p.is_verified or c.is_creator,
         case when c.is_creator then 'black' else p.verified_style end,
         g.model_id, m.name, g.serial, g.variant, g.backdrop, g.pattern, g.rarity
  from public.profiles p
  cross join lateral (select exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'creator') as is_creator) c
  left join public.gifts g on g.id = p.status_gift_id
  left join public.gift_models m on m.id = g.model_id
  where auth.uid() is not null and p.id = any (_uids)
  limit 300
$$;

-- ---------- Рейтинг ----------
create table public.rating_events (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  delta      int not null,
  reason     text not null check (reason in ('gift_sent', 'gift_resold', 'gift_converted')),
  gift_id    bigint,
  created_at timestamptz not null default now()
);
create index rating_events_user_idx on public.rating_events (user_id, created_at desc);
alter table public.rating_events enable row level security;
revoke all on public.rating_events from anon, public, authenticated;

create or replace function public.rating_level(_p int)
returns int language sql immutable as $$
  select case when _p >= 0 then (select count(*)::int from unnest(array[25, 100, 300, 800, 2000, 5000, 12000, 30000]) t where _p >= t)
              else - least(5, ceil(-_p / 20.0)::int) end
$$;

create or replace function public.user_rating(_uid uuid)
returns table (points int, level int, level_from int, next_level_at int)
language sql stable security definer set search_path = public as $$
  with s as (select coalesce(sum(delta), 0)::int as p from public.rating_events where user_id = _uid)
  select s.p, public.rating_level(s.p),
         coalesce((select max(t) from unnest(array[25, 100, 300, 800, 2000, 5000, 12000, 30000]) t where t <= s.p), 0),
         (select min(t) from unnest(array[25, 100, 300, 800, 2000, 5000, 12000, 30000]) t where t > s.p)
  from s where auth.uid() is not null
$$;

create or replace function public._rating_reward(_price int) returns int language sql immutable as $$
  select greatest(1, ceil(_price / 100.0)::int)
$$;

-- Комиссия маркетплейса зависит от уровня продавца: выше уровень — ниже комиссия
create or replace function public.market_fee_pct(_uid uuid default auth.uid())
returns int language sql stable security definer set search_path = public as $$
  select case
    when l < 0 then 12 when l <= 1 then 10 when l <= 3 then 9 when l <= 5 then 8 when l <= 7 then 7 else 6 end
  from (select public.rating_level(coalesce((select sum(delta) from public.rating_events where user_id = _uid), 0)::int) as l) x
$$;

-- ---------- Улучшение: независимые модель, фон и узор с редкостью в промилле ----------
create or replace function public._roll(_pm int[])
returns int language plpgsql volatile as $$
declare _r int := floor(random() * 1000)::int; _acc int := 0; _i int;
begin
  for _i in 1 .. array_length(_pm, 1) loop
    _acc := _acc + _pm[_i];
    if _r < _acc then return _i; end if;
  end loop;
  return array_length(_pm, 1);
end;
$$;

create or replace function public.upgrade_gift(_gift bigint)
returns public.gifts language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _g  public.gifts;
  _m  public.gift_models;
  _vk text[] := array['classic','sunset','mint','azure','orchid','ruby','golden','void'];
  _vp int[]  := array[220, 170, 170, 140, 100, 90, 90, 20];
  _bk text[] := array['sky','mint','peach','lilac','sand','rose','ocean','forest','amber','berry','dusk','aurora','ember','obsidian','pearl'];
  _bp int[]  := array[100,100,100,100,100,100, 70,70,70,70, 30,30,30, 15,15];
  _pk text[] := array['dots','rings','waves','sparks','grid','petals','stripes','rays'];
  _pp int[]  := array[200, 180, 160, 140, 110, 90, 70, 50];
  _vi int; _bi int; _pi int; _prob double precision; _rarity text;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _g from public.gifts where id = _gift for update;
  if not found or _g.owner_id <> _me then raise exception 'gift_not_found'; end if;
  if _g.upgraded_at is not null then raise exception 'already_upgraded'; end if;
  if _g.listed_price is not null then raise exception 'gift_listed'; end if;
  select * into _m from public.gift_models where id = _g.model_id;

  perform public._wallet_take(_me, _m.upgrade_cost, 'gift_upgrade', _g.id::text);

  _vi := public._roll(_vp); _bi := public._roll(_bp); _pi := public._roll(_pp);
  _prob := (_vp[_vi] / 1000.0) * (_bp[_bi] / 1000.0) * (_pp[_pi] / 1000.0);
  _rarity := case when _prob < 0.00022 then 'legendary' when _prob < 0.0006 then 'epic' when _prob < 0.0014 then 'rare' else 'common' end;

  update public.gifts
  set upgraded_at = now(), rarity = _rarity,
      variant = _vk[_vi], variant_pm = _vp[_vi],
      backdrop = _bk[_bi], backdrop_pm = _bp[_bi],
      pattern = _pk[_pi], pattern_pm = _pp[_pi]
  where id = _g.id returning * into _g;
  insert into public.gift_events (gift_id, kind, from_user, to_user, price) values (_g.id, 'upgraded', _me, _me, _m.upgrade_cost);
  return _g;
end;
$$;

-- ---------- Отправка подарка: теперь немного повышает рейтинг отправителя ----------
create or replace function public.send_gift(_to uuid, _model text, _message text default null, _hide_sender boolean default false)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _m  public.gift_models;
  _id bigint;
  _name text;
  _reward int;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  perform public._gift_rate_check(_me);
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

  -- рейтинг: чуть-чуть вверх, но не больше 100 очков в сутки (защита от накрутки)
  _reward := public._rating_reward(_m.price_stars);
  if coalesce((select sum(delta) from public.rating_events
               where user_id = _me and delta > 0 and created_at > now() - interval '1 day'), 0) + _reward <= 100 then
    insert into public.rating_events (user_id, delta, reason, gift_id) values (_me, _reward, 'gift_sent', _id);
  end if;

  select display_name into _name from public.profiles where id = _me;
  perform public.system_send(_to, case when coalesce(_hide_sender, false)
    then 'Вам подарили «' || _m.name || '» от скрытого отправителя. Он в вашем профиле.'
    else 'Вам подарили «' || _m.name || '»: ' || coalesce(_name, 'пользователь') || '. Он в вашем профиле.' end);
  return _id;
end;
$$;

-- Штраф дарителю, если получатель перепродал или обменял подарок (один раз на подарок)
create or replace function public._rating_penalize_sender(_g public.gifts, _seller uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _price int;
begin
  if _g.penalized or _g.sender_id is null or _g.sender_id = _seller then return; end if;
  -- штраф только если продаёт тот, кому подарок подарили, а не тот, кто купил его позже
  if not exists (select 1 from public.gift_events where gift_id = _g.id and kind = 'sent' and to_user = _seller) then return; end if;
  select price_stars into _price from public.gift_models where id = _g.model_id;
  insert into public.rating_events (user_id, delta, reason, gift_id)
  values (_g.sender_id, - 2 * public._rating_reward(_price), _reason, _g.id);
  update public.gifts set penalized = true where id = _g.id;
end;
$$;
revoke execute on function public._rating_penalize_sender(public.gifts, uuid, text) from public, anon, authenticated;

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
  perform public._rating_penalize_sender(_g, _me, 'gift_converted');
  delete from public.gifts where id = _g.id;
  perform public._wallet_give(_me, _back, 'gift_convert', _g.id::text);
  return _back;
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

  _fee := ceil(_g.listed_price * public.market_fee_pct(_g.owner_id) / 100.0);
  perform public._wallet_take(_me, _g.listed_price, 'market_buy', _g.id::text);
  perform public._wallet_give(_g.owner_id, _g.listed_price - _fee, 'market_sale', _g.id::text);
  insert into public.gift_events (gift_id, kind, from_user, to_user, price) values (_g.id, 'sold', _g.owner_id, _me, _g.listed_price);
  perform public._rating_penalize_sender(_g, _g.owner_id, 'gift_resold');
  update public.gifts set owner_id = _me, listed_price = null, pinned = false, hidden = false where id = _g.id;
  perform public.system_send(_g.owner_id, 'Ваш подарок куплен за ' || _g.listed_price || ' звёзд (комиссия ' || _fee || '). Вам зачислено ' || (_g.listed_price - _fee) || '.');
end;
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
    _fee := ceil(_price * public.market_fee_pct(_n.owner_id) / 100.0);
    perform public._wallet_give(_n.owner_id, _price - _fee, 'market_sale', 'number:' || _num);
    update public.profiles set collectible_number = null where id = _n.owner_id and collectible_number = _num;
    perform public.system_send(_n.owner_id, 'Ваш номер ' || _num || ' куплен за ' || _price || ' звёзд. Вам зачислено ' || (_price - _fee) || '.');
  end if;
  update public.collectible_numbers set owner_id = _me, list_price = null where num = _num;
end;
$$;

-- ---------- Передача подарка другому человеку (25 звёзд, не продажа: рейтинг не страдает) ----------
create or replace function public.transfer_gift(_gift bigint, _to uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _g public.gifts; _m public.gift_models; _name text;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  if _to is null or _to = _me or _to = public.sys_id() then raise exception 'invalid_recipient'; end if;
  if not exists (select 1 from public.profiles where id = _to) or public.has_active_sanction(_to, 'ban') then raise exception 'user_not_found'; end if;
  if public._blocked_between(_me, _to) then raise exception 'blocked'; end if;
  select * into _g from public.gifts where id = _gift for update;
  if not found or _g.owner_id <> _me then raise exception 'gift_not_found'; end if;
  if _g.upgraded_at is null then raise exception 'upgrade_required'; end if;
  if _g.listed_price is not null then raise exception 'gift_listed'; end if;
  select * into _m from public.gift_models where id = _g.model_id;

  perform public._wallet_take(_me, 25, 'gift_transfer', _g.id::text);
  insert into public.gift_events (gift_id, kind, from_user, to_user, price) values (_g.id, 'transferred', _me, _to, 25);
  update public.gifts set owner_id = _to, pinned = false, hidden = false where id = _g.id;
  select display_name into _name from public.profiles where id = _me;
  perform public.system_send(_to, coalesce(_name, 'Пользователь') || ' передал(а) вам подарок «' || _m.name || ' #' || _g.serial || '».');
end;
$$;

-- ---------- Список подарков с новыми полями ----------
drop function public.gift_list(uuid, boolean, text, int);
create or replace function public.gift_list(_where_owner uuid, _only_listed boolean, _model text, _limit int)
returns table (
  id bigint, model_id text, model_name text, serial int, total_supply int, owner_id uuid,
  sender_id uuid, sender_name text, hide_sender boolean, message text, hidden boolean, pinned boolean,
  upgraded boolean, backdrop text, pattern text, rarity text, listed_price bigint,
  base_price int, upgrade_cost int, created_at timestamptz, owner_username text, owner_name text,
  variant text, variant_pm int, backdrop_pm int, pattern_pm int, is_status boolean
) language sql stable security definer set search_path = public as $$
  select g.id, g.model_id, m.name, g.serial, m.total_supply, g.owner_id,
         case when g.hide_sender and auth.uid() is distinct from g.sender_id then null else g.sender_id end,
         case when g.hide_sender and auth.uid() is distinct from g.sender_id then null else sp.display_name end,
         g.hide_sender,
         case when auth.uid() = g.owner_id or auth.uid() = g.sender_id then g.message else null end,
         g.hidden, g.pinned, g.upgraded_at is not null, g.backdrop, g.pattern, g.rarity, g.listed_price,
         m.price_stars, m.upgrade_cost, g.created_at, op.username, op.display_name,
         g.variant, g.variant_pm, g.backdrop_pm, g.pattern_pm, op.status_gift_id = g.id
  from public.gifts g
  join public.gift_models m on m.id = g.model_id
  join public.profiles op on op.id = g.owner_id
  left join public.profiles sp on sp.id = g.sender_id
  where auth.uid() is not null
    and (_where_owner is null or g.owner_id = _where_owner)
    and (not _only_listed or g.listed_price is not null)
    and (_model is null or g.model_id = _model)
    and (g.owner_id = auth.uid() or not g.hidden)
  order by case when _only_listed then g.listed_price end asc,
           g.pinned desc, g.id desc
  limit least(coalesce(_limit, 100), 200)
$$;

-- ---------- Рейтинг в таблице лидеров ----------
create or replace function public.leaderboard(_kind text)
returns table (rank bigint, user_id uuid, display_name text, username text, avatar_url text, is_verified boolean, score bigint, me boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if _kind not in ('collection', 'generous', 'rare', 'rating') then raise exception 'invalid_kind'; end if;
  return query
  with s as (
    select p.id as uid,
      case _kind
        when 'collection' then (select coalesce(sum(m.price_stars + case when g.upgraded_at is not null then m.upgrade_cost else 0 end), 0)
                                from public.gifts g join public.gift_models m on m.id = g.model_id where g.owner_id = p.id)
        when 'generous'   then (select coalesce(sum(m.price_stars), 0)
                                from public.gifts g join public.gift_models m on m.id = g.model_id
                                where g.sender_id = p.id and not g.hide_sender)
        when 'rating'     then (select coalesce(sum(re.delta), 0) from public.rating_events re where re.user_id = p.id)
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

-- ---------- Ответы на сообщения ----------
alter table public.messages add column reply_to bigint references public.messages(id) on delete set null;
create or replace function public.messages_reply_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.reply_to is not null and not exists (select 1 from public.messages where id = new.reply_to and chat_id = new.chat_id) then
      raise exception 'invalid_reply';
    end if;
  elsif new.reply_to is distinct from old.reply_to and new.reply_to is not null then
    raise exception 'invalid_reply';
  end if;
  return new;
end;
$$;
create trigger messages_reply_guard_trg before insert or update of reply_to on public.messages
  for each row execute function public.messages_reply_guard();

-- ---------- Права ----------
do $$
declare _f text;
begin
  foreach _f in array array[
    'crest_transfer_fee(numeric)', 'send_crest(uuid,numeric)', 'set_status_gift(bigint)', 'user_badges(uuid[])',
    'rating_level(int)', 'user_rating(uuid)', 'market_fee_pct(uuid)', 'transfer_gift(bigint,uuid)',
    'upgrade_gift(bigint)', 'send_gift(uuid,text,text,boolean)', 'convert_gift(bigint)', 'gift_buy(bigint,bigint)',
    'number_buy(text,bigint)', 'gift_list(uuid,boolean,text,int)', 'leaderboard(text)']
  loop
    execute format('revoke execute on function public.%s from public, anon', _f);
    execute format('grant execute on function public.%s to authenticated', _f);
  end loop;
end $$;
revoke execute on function public._roll(int[]) from public, anon, authenticated;
revoke execute on function public._rating_reward(int) from public, anon, authenticated;
revoke execute on function public._gift_status_clear() from public, anon, authenticated;
