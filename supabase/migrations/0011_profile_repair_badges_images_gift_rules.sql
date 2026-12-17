-- =====================================================================
-- 0011: самовосстановление профиля (фикс вечной «Загрузки профиля»),
--       значок «Мажор» и скрытие значков, фото и баннер профиля,
--       оценка подарка, правила продажи, новые дизайны карт
-- =====================================================================

-- ---------- 1. Самовосстановление профиля ----------
-- Если профиль не создался (аккаунт появился до миграций / сбой триггера),
-- клиент вызывает эту функцию. Она идемпотентна и создаёт только свой профиль.
create or replace function public.ensure_profile()
returns void language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _u  auth.users;
  _username text;
  _display  text;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  if exists (select 1 from public.profiles where id = _me) then
    insert into public.wallets (user_id) values (_me) on conflict do nothing;
    return;
  end if;
  select * into _u from auth.users where id = _me;
  if not found then raise exception 'not_authenticated'; end if;
  _username := 'user_' || substr(replace(_me::text, '-', ''), 1, 10);
  _display := left(coalesce(nullif(trim(_u.raw_user_meta_data->>'display_name'), ''), 'Новый пользователь'), 64);
  insert into public.profiles (id, username, display_name) values (_me, _username, _display) on conflict do nothing;
  insert into public.wallets (user_id) values (_me) on conflict do nothing;
  perform public.system_send(_me,
    E'Добро пожаловать в Cardinal!\n\nЭто официальный бот Cardinal. Здесь вы получаете уведомления о безопасности аккаунта и о покупках.\n\nОтветить в этот чат нельзя.');
end;
$$;
revoke execute on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated;

-- ---------- 2. Значки: «Мажор», скрытие ----------
alter table public.profiles add column major boolean not null default false;
alter table public.profiles add column hide_verified boolean not null default false;
alter table public.profiles add column hide_major boolean not null default false;
alter table public.profiles add column banner_url text;

drop function if exists public.user_badges(uuid[]);
create function public.user_badges(_uids uuid[])
returns table (user_id uuid, verified boolean, style text, major boolean, st_model text, st_name text, st_serial int,
               st_variant text, st_backdrop text, st_pattern text, st_rarity text)
language sql stable security definer set search_path = public as $$
  select p.id,
         (p.is_verified or c.is_creator) and not p.hide_verified,
         case when c.is_creator then 'black' else p.verified_style end,
         (p.major or c.is_creator) and not p.hide_major,
         g.model_id, m.name, g.serial, g.variant, g.backdrop, g.pattern, g.rarity
  from public.profiles p
  cross join lateral (select exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'creator') as is_creator) c
  left join public.gifts g on g.id = p.status_gift_id
  left join public.gift_models m on m.id = g.model_id
  where auth.uid() is not null and p.id = any (_uids)
  limit 300
$$;
revoke execute on function public.user_badges(uuid[]) from public, anon;
grant execute on function public.user_badges(uuid[]) to authenticated;

create or replace function public.set_badge_visibility(_hide_verified boolean, _hide_major boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  update public.profiles set hide_verified = coalesce(_hide_verified, hide_verified),
                             hide_major = coalesce(_hide_major, hide_major)
  where id = auth.uid();
end;
$$;

create or replace function public.admin_set_major(_user uuid, _value boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('set_verified') then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.profiles where id = _user and not is_system) then raise exception 'user_not_found'; end if;
  update public.profiles set major = _value where id = _user;
  perform public.audit('set_major', _user, jsonb_build_object('value', _value));
  if _value then
    perform public.system_send(_user, E'Вам выдан значок «Мажор». Он показывается рядом с именем. Скрыть его можно в «Настройки → Имя и о себе».');
  end if;
end;
$$;

-- Верификация: уведомление от бота (и при ручной выдаче тоже)
create or replace function public.admin_decide_verification(_id bigint, _approve boolean, _note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare _v public.verification_requests;
begin
  if not public.has_perm('review_verification') then raise exception 'forbidden'; end if;
  select * into _v from public.verification_requests where id = _id for update;
  if not found or _v.status <> 'pending' then raise exception 'not_found'; end if;
  update public.verification_requests
  set status = case when _approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), decision_note = left(_note, 500)
  where id = _id;
  if _approve and _v.target_type = 'user' then
    update public.profiles set is_verified = true, hide_verified = false where id = _v.user_id;
  end if;
  perform public.audit('verification_' || case when _approve then 'approved' else 'rejected' end,
                       _v.user_id, jsonb_build_object('request_id', _id, 'note', _note));
  perform public.system_send(_v.user_id, case when _approve
    then E'Поздравляем! Ваш аккаунт верифицирован, рядом с именем уже появилась галочка.\n\nГалочка подтверждает, что аккаунт настоящий. Её можно скрыть в «Настройки → Имя и о себе».'
    else format(E'Заявка на верификацию отклонена.%s', coalesce(E'\nПричина: ' || nullif(trim(_note), ''), '')) end);
end;
$$;

create or replace function public.admin_set_verified(_user uuid, _value boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('set_verified') then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.profiles where id = _user and not is_system) then raise exception 'user_not_found'; end if;
  update public.profiles set is_verified = _value, hide_verified = case when _value then false else hide_verified end where id = _user;
  perform public.audit('set_verified', _user, jsonb_build_object('value', _value));
  if _value then
    perform public.system_send(_user, E'Ваш аккаунт верифицирован: рядом с именем появилась галочка. Её можно скрыть в «Настройки → Имя и о себе».');
  end if;
end;
$$;

revoke execute on function public.set_badge_visibility(boolean, boolean), public.admin_set_major(uuid, boolean) from public, anon;
grant execute on function public.set_badge_visibility(boolean, boolean), public.admin_set_major(uuid, boolean) to authenticated;

-- ---------- 3. Фото и баннер профиля ----------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('avatars', 'avatars', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do update set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
    execute 'drop policy if exists avatars_insert on storage.objects';
    execute $p$create policy avatars_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
    execute 'drop policy if exists avatars_delete on storage.objects';
    execute $p$create policy avatars_delete on storage.objects for delete to authenticated
      using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
  end if;
end $$;

-- Картинки профиля могут указывать только на своё хранилище аватаров
create or replace function public.profiles_image_guard()
returns trigger language plpgsql as $$
begin
  if new.avatar_url is distinct from old.avatar_url and new.avatar_url is not null
     and position('/storage/v1/object/public/avatars/' || new.id::text || '/' in new.avatar_url) = 0 then
    raise exception 'bad_image_url';
  end if;
  if new.banner_url is distinct from old.banner_url and new.banner_url is not null
     and position('/storage/v1/object/public/avatars/' || new.id::text || '/' in new.banner_url) = 0 then
    raise exception 'bad_image_url';
  end if;
  return new;
end;
$$;
create trigger profiles_image_guard_trg before update on public.profiles
  for each row execute function public.profiles_image_guard();
grant update (banner_url) on public.profiles to authenticated;

-- ---------- 4. Подарки: оценка и правила продажи ----------
-- Оценка по редкости. Это ориентир, а не цена: реальную цену задаёт рынок.
create or replace function public.gift_value(_gift bigint)
returns bigint language sql stable security definer set search_path = public as $$
  select case when g.upgraded_at is null then m.price_stars::bigint
    else greatest(m.price_stars + m.upgrade_cost,
      round((m.price_stars + m.upgrade_cost)
        * least(150, greatest(1, power(1e9 / greatest(1, g.variant_pm::numeric * g.backdrop_pm * g.pattern_pm), 0.6) / 12))
        * case when g.serial = 1 then 5 when g.serial <= 10 then 3 when g.serial <= 100 then 1.5 else 1 end)::bigint)
    end
  from public.gifts g join public.gift_models m on m.id = g.model_id
  where g.id = _gift and auth.uid() is not null
$$;

-- Обычный подарок можно обменять на звёзды только 14 дней после получения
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
  if _g.created_at < now() - interval '14 days' then raise exception 'convert_expired'; end if;
  select * into _m from public.gift_models where id = _g.model_id;
  _back := floor(_m.price_stars * 0.7);
  perform public._rating_penalize_sender(_g, _me, 'gift_converted');
  delete from public.gifts where id = _g.id;
  perform public._wallet_give(_me, _back, 'gift_convert', _g.id::text);
  return _back;
end;
$$;

-- Мгновенная продажа улучшенного (коллекционного) подарка системе: без комиссии, но дешевле рынка.
-- Выплата = 70% от потраченного на него и не больше 70% от цены, по которой его купил текущий владелец,
-- поэтому заработать на этом нельзя.
create or replace function public.gift_sell_system(_gift bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _g  public.gifts;
  _m  public.gift_models;
  _basis bigint;
  _last public.gift_events;
  _back bigint;
begin
  if _me is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(_me);
  select * into _g from public.gifts where id = _gift for update;
  if not found or _g.owner_id <> _me then raise exception 'gift_not_found'; end if;
  if _g.upgraded_at is null then raise exception 'not_upgraded'; end if;
  if _g.listed_price is not null then raise exception 'gift_listed'; end if;
  select * into _m from public.gift_models where id = _g.model_id;
  _basis := _m.price_stars + _m.upgrade_cost;
  select * into _last from public.gift_events
   where gift_id = _g.id and kind in ('sold', 'sent', 'transferred') order by id desc limit 1;
  if _last.kind = 'sold' then _basis := least(_basis, coalesce(_last.price, 0)); end if;
  if _last.kind = 'transferred' then
    -- цена, за которую его получили, неизвестна: считаем только от цены самого подарка, без апгрейда
    _basis := _m.price_stars;
  end if;
  _back := floor(_basis * 0.7);
  if _back < 1 then raise exception 'not_sellable'; end if;
  perform public._rating_penalize_sender(_g, _me, 'gift_converted');
  delete from public.gifts where id = _g.id;
  perform public._wallet_give(_me, _back, 'gift_convert', _g.id::text);
  return _back;
end;
$$;

revoke execute on function public.gift_value(bigint), public.convert_gift(bigint), public.gift_sell_system(bigint) from public, anon;
grant execute on function public.gift_value(bigint), public.convert_gift(bigint), public.gift_sell_system(bigint) to authenticated;

-- ---------- 5. Новые дизайны карт ----------
insert into public.card_designs (id, name, descr, price_crest, sort) values
  ('ocean',    'Океан',    'Глубина и свет', 1.2, 9),
  ('sakura',   'Сакура',   'Цветущая вишня', 1.5, 10),
  ('rainbow',  'Радуга',   'Яркая радуга и облака', 2.5, 11),
  ('marble',   'Мрамор',   'Белый мрамор с золотой жилой', 3.5, 12),
  ('cosmos',   'Космос',   'Звёздное небо и туманность', 4, 13)
on conflict (id) do nothing;

-- ---------- 6. Баннер в публичном профиле ----------
drop function if exists public.user_public(uuid);
create function public.user_public(_uid uuid)
returns table (
  id uuid, username text, display_name text, bio text, avatar_url text, is_verified boolean, is_system boolean,
  created_at timestamptz, followers bigint, following bigint, posts bigint,
  i_follow boolean, follows_me boolean, i_blocked boolean, blocked_me boolean, banner_url text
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
         p.banner_url
  from public.profiles p
  where p.id = _uid
    and auth.uid() is not null
    and public.me_not_banned()
    and (p.id = auth.uid() or not public.has_active_sanction(p.id, 'ban'));
$$;
revoke execute on function public.user_public(uuid) from public, anon;
grant execute on function public.user_public(uuid) to authenticated;
