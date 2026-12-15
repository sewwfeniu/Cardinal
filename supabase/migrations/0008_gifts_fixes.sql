-- 0008: исправления после анализа этапа 7

-- Выставленный на продажу подарок обязан быть улучшенным (раньше проверка была пустой)
alter table public.gifts drop constraint if exists gifts_check1;
do $$
declare _c text;
begin
  for _c in select conname from pg_constraint
            where conrelid = 'public.gifts'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%or true%'
  loop
    execute format('alter table public.gifts drop constraint %I', _c);
  end loop;
end $$;
alter table public.gifts add constraint gifts_listed_needs_upgrade check (listed_price is null or upgraded_at is not null);

create index if not exists gifts_sender_idx on public.gifts (sender_id) where sender_id is not null;

-- При выставлении на продажу подарок снова виден всем (скрытый лот покупатели бы не нашли)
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
  update public.gifts set listed_price = _price, pinned = false, hidden = false where id = _gift;
end;
$$;

-- Нельзя скрывать выставленный на продажу подарок
create or replace function public.gift_set_flags(_gift bigint, _hidden boolean, _pinned boolean)
returns void language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid(); _g public.gifts;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  select * into _g from public.gifts where id = _gift and owner_id = _me for update;
  if not found then raise exception 'gift_not_found'; end if;
  if _g.listed_price is not null then raise exception 'gift_listed'; end if;
  if coalesce(_pinned, false) and (select count(*) from public.gifts where owner_id = _me and pinned and id <> _gift) >= 6 then
    raise exception 'too_many_pinned';
  end if;
  update public.gifts
  set hidden = coalesce(_hidden, hidden),
      pinned = coalesce(_pinned, pinned) and not coalesce(_hidden, hidden)
  where id = _gift;
end;
$$;

-- Ограничение частоты отправки подарков: не больше 30 в минуту на пользователя
create or replace function public._gift_rate_check(_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.gift_events where kind = 'sent' and from_user = _uid and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'rate_limited';
  end if;
end;
$$;
revoke execute on function public._gift_rate_check(uuid) from public, anon, authenticated;
create index if not exists gift_events_from_idx on public.gift_events (from_user, created_at desc) where kind = 'sent';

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

  select display_name into _name from public.profiles where id = _me;
  perform public.system_send(_to, case when coalesce(_hide_sender, false)
    then 'Вам подарили «' || _m.name || '» от скрытого отправителя. Он в вашем профиле.'
    else 'Вам подарили «' || _m.name || '»: ' || coalesce(_name, 'пользователь') || '. Он в вашем профиле.' end);
  return _id;
end;
$$;
revoke execute on function public.send_gift(uuid, text, text, boolean) from public, anon;
grant execute on function public.send_gift(uuid, text, text, boolean) to authenticated;
