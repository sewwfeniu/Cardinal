-- =====================================================================
-- 0010: карта crest (скрыть/показать, покупные дизайны) и жёсткий рейтинг:
--       рейтинг растёт ТОЛЬКО за траты (покупки), не за активность
-- =====================================================================

-- ---------- Журнал: новый вид операции ----------
alter table public.wallet_transactions drop constraint wallet_transactions_kind_check;
alter table public.wallet_transactions add constraint wallet_transactions_kind_check check (kind in (
  'purchase', 'refund', 'exchange_stars_to_crest', 'exchange_crest_to_stars', 'admin_adjust',
  'gift_send', 'gift_upgrade', 'gift_convert', 'market_buy', 'market_sale', 'number_buy',
  'crest_send', 'crest_receive', 'gift_transfer', 'design_buy'));

-- ---------- Рейтинг: причины, жёсткие коэффициенты ----------
alter table public.rating_events drop constraint rating_events_reason_check;
alter table public.rating_events add constraint rating_events_reason_check check (reason in (
  'gift_sent', 'gift_resold', 'gift_converted', 'purchase', 'market_buy', 'number_buy', 'design_buy', 'refund'));

-- +1 очко за каждые 200 звёзд потраченного (раньше было за 100)
create or replace function public._rating_reward(_price int) returns int language sql immutable as $$
  select greatest(1, ceil(_price / 200.0)::int)
$$;

-- Штраф дарителю втрое больше награды (раньше вдвое)
create or replace function public._rating_penalize_sender(_g public.gifts, _seller uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _price int;
begin
  if _g.penalized or _g.sender_id is null or _g.sender_id = _seller then return; end if;
  if not exists (select 1 from public.gift_events where gift_id = _g.id and kind = 'sent' and to_user = _seller) then return; end if;
  select price_stars into _price from public.gift_models where id = _g.model_id;
  insert into public.rating_events (user_id, delta, reason, gift_id)
  values (_g.sender_id, - 3 * public._rating_reward(_price), _reason, _g.id);
  update public.gifts set penalized = true where id = _g.id;
end;
$$;
revoke execute on function public._rating_penalize_sender(public.gifts, uuid, text) from public, anon, authenticated;

-- Рейтинг за покупки: настоящая оплата звёзд, покупка на маркете, номера, дизайны карты.
-- Срабатывает на записи в журнал, поэтому клиент повлиять не может. Не больше 100 очков в сутки.
create or replace function public._rating_on_tx() returns trigger
language plpgsql security definer set search_path = public as $$
declare _stars numeric; _pts int; _reason text;
begin
  _reason := case new.kind when 'purchase' then 'purchase' when 'market_buy' then 'market_buy'
             when 'number_buy' then 'number_buy' when 'design_buy' then 'design_buy' when 'refund' then 'refund' end;
  if _reason is null then return new; end if;
  _stars := abs(new.amount) * case when new.currency = 'crest' then 1000 else 1 end;
  _pts := public._rating_reward(least(_stars, 1000000)::int);
  if _reason = 'refund' then
    insert into public.rating_events (user_id, delta, reason) values (new.user_id, - _pts, 'refund');
  elsif coalesce((select sum(delta) from public.rating_events
                  where user_id = new.user_id and delta > 0 and created_at > now() - interval '1 day'), 0) + _pts <= 100 then
    insert into public.rating_events (user_id, delta, reason) values (new.user_id, _pts, _reason);
  end if;
  return new;
end;
$$;
revoke execute on function public._rating_on_tx() from public, anon, authenticated;
create trigger wallet_tx_rating after insert on public.wallet_transactions
  for each row execute function public._rating_on_tx();

-- ---------- Карта crest ----------
alter table public.profiles add column show_card boolean not null default true;
alter table public.profiles add column card_design text not null default 'cardinal';

create table public.card_designs (
  id          text primary key,
  name        text not null,
  descr       text not null default '',
  price_crest numeric(20, 6) not null check (price_crest >= 0),
  sort        int not null default 0,
  is_active   boolean not null default true
);
create table public.user_card_designs (
  user_id     uuid not null references auth.users(id) on delete cascade,
  design_id   text not null references public.card_designs(id),
  acquired_at timestamptz not null default now(),
  primary key (user_id, design_id)
);
alter table public.card_designs enable row level security;
alter table public.user_card_designs enable row level security;
create policy card_designs_read on public.card_designs for select to authenticated using (is_active);
create policy user_card_designs_own on public.user_card_designs for select to authenticated using (user_id = auth.uid());
revoke all on public.card_designs, public.user_card_designs from anon, public;
revoke insert, update, delete on public.card_designs, public.user_card_designs from authenticated;
grant select on public.card_designs, public.user_card_designs to authenticated;

insert into public.card_designs (id, name, descr, price_crest, sort) values
  ('cardinal', 'Cardinal',  'Классическая синяя карта', 0, 0),
  ('graphite', 'Графит',    'Строгий тёмный металл', 0.1, 1),
  ('aurora',   'Аврора',    'Северное сияние', 0.3, 2),
  ('rose',     'Розовое золото', 'Тёплый перламутр', 0.5, 3),
  ('emerald',  'Изумруд',   'Глубокий зелёный', 0.8, 4),
  ('sunset',   'Закат',     'Огненный градиент', 1, 5),
  ('obsidian', 'Обсидиан',  'Чёрная карта с золотом', 2, 6),
  ('royal',    'Корона',    'Золотая карта для избранных', 3, 7),
  ('holo',     'Голограмма','Переливающаяся, живая', 5, 8);

create or replace function public.card_designs_list()
returns table (id text, name text, descr text, price_crest numeric, owned boolean, active boolean)
language sql stable security definer set search_path = public as $$
  select d.id, d.name, d.descr, d.price_crest,
         (d.price_crest = 0 or exists (select 1 from public.user_card_designs u where u.user_id = auth.uid() and u.design_id = d.id)),
         (select p.card_design = d.id from public.profiles p where p.id = auth.uid())
  from public.card_designs d
  where d.is_active and auth.uid() is not null
  order by d.sort
$$;

create or replace function public.buy_card_design(_id text)
returns void language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _d  public.card_designs;
  _w  public.wallets;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _d from public.card_designs where id = _id and is_active;
  if not found then raise exception 'design_not_found'; end if;
  if _d.price_crest = 0 or exists (select 1 from public.user_card_designs where user_id = _me and design_id = _id) then
    raise exception 'already_owned';
  end if;
  insert into public.wallets (user_id) values (_me) on conflict do nothing;
  select * into _w from public.wallets where user_id = _me for update;
  if _w.crest < _d.price_crest then raise exception 'insufficient_funds'; end if;
  update public.wallets set crest = crest - _d.price_crest, updated_at = now() where user_id = _me returning * into _w;
  insert into public.user_card_designs (user_id, design_id) values (_me, _id);
  insert into public.wallet_transactions (user_id, kind, currency, amount, balance_after, ref)
  values (_me, 'design_buy', 'crest', - _d.price_crest, _w.crest, _id);
  update public.profiles set card_design = _id where id = _me;
end;
$$;

create or replace function public.set_card_design(_id text)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _d public.card_designs;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _d from public.card_designs where id = _id and is_active;
  if not found then raise exception 'design_not_found'; end if;
  if _d.price_crest > 0 and not exists (select 1 from public.user_card_designs where user_id = _me and design_id = _id) then
    raise exception 'design_not_owned';
  end if;
  update public.profiles set card_design = _id where id = _me;
end;
$$;

create or replace function public.set_show_card(_show boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  update public.profiles set show_card = coalesce(_show, true) where id = auth.uid();
end;
$$;

-- Что видно о карте пользователя: чужая скрытая карта не показывается вовсе
create or replace function public.card_public(_uid uuid)
returns table (show_card boolean, design text)
language sql stable security definer set search_path = public as $$
  select p.show_card or p.id = auth.uid(), case when p.show_card or p.id = auth.uid() then p.card_design end
  from public.profiles p
  where p.id = _uid and auth.uid() is not null and public.me_not_banned()
$$;

revoke execute on function public.card_designs_list(), public.buy_card_design(text), public.set_card_design(text),
  public.set_show_card(boolean), public.card_public(uuid) from public, anon;
grant execute on function public.card_designs_list(), public.buy_card_design(text), public.set_card_design(text),
  public.set_show_card(boolean), public.card_public(uuid) to authenticated;
