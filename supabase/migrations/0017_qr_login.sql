-- 0017: вход на сайте по QR-коду. Телефон, где вы уже вошли, подтверждает вход на другом устройстве.
-- Секрет остаётся только в браузере (в базе его хеш), токен выдаётся один раз и только владельцу секрета.

create or replace function public.schema_version() returns int language sql immutable as $$ select 17 $$;

create table public.qr_logins (
  id uuid primary key default gen_random_uuid(),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  code text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 minutes',
  status text not null default 'pending' check (status in ('pending', 'approved', 'consumed', 'denied')),
  user_id uuid references auth.users(id) on delete cascade,
  token_hash text
);
create index qr_logins_created_idx on public.qr_logins (created_at);
alter table public.qr_logins enable row level security;
revoke all on public.qr_logins from anon, authenticated, public;

-- Браузер создаёт запрос и получает id (для QR) и короткий код для сверки на телефоне
create or replace function public.qr_login_create(_secret_hash text)
returns table (id uuid, code text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare _row public.qr_logins;
begin
  if _secret_hash is null or _secret_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid_request'; end if;
  delete from public.qr_logins where created_at < now() - interval '1 hour';
  if (select count(*) from public.qr_logins where created_at > now() - interval '1 minute') >= 300 then
    raise exception 'rate_limited';
  end if;
  insert into public.qr_logins (secret_hash, code) values (_secret_hash, lpad((floor(random() * 10000))::int::text, 4, '0'))
  returning * into _row;
  return query select _row.id, _row.code, _row.expires_at;
end;
$$;

-- Телефон: что за запрос (для экрана подтверждения)
create or replace function public.qr_login_info(_id uuid)
returns table (code text, seconds_left int)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  return query select l.code, greatest(0, extract(epoch from l.expires_at - now())::int)
    from public.qr_logins l where l.id = _id and l.status = 'pending' and l.expires_at > now();
  if not found then raise exception 'qr_expired'; end if;
end;
$$;

-- Телефон: проверка перед выдачей входа. Возвращает почту для Edge Function, которая создаёт одноразовую ссылку.
create or replace function public.qr_login_authorize(_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare _email text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  perform public.assert_active(auth.uid());
  if not exists (select 1 from public.qr_logins where id = _id and status = 'pending' and expires_at > now()) then
    raise exception 'qr_expired';
  end if;
  select email into _email from auth.users where id = auth.uid();
  if _email is null then raise exception 'no_email'; end if;
  return _email;
end;
$$;

create or replace function public.qr_login_deny(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.qr_logins set status = 'denied' where id = _id and status = 'pending';
end;
$$;

-- Только сервер (service_role, Edge Function): сохранить токен для подтверждённого запроса
create or replace function public.qr_login_store(_id uuid, _user uuid, _token_hash text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.qr_logins set status = 'approved', user_id = _user, token_hash = _token_hash
  where id = _id and status = 'pending' and expires_at > now();
  if not found then raise exception 'qr_expired'; end if;
end;
$$;

-- Браузер опрашивает; токен отдаётся один раз и только при совпадении секрета
create or replace function public.qr_login_poll(_id uuid, _secret text)
returns table (status text, token_hash text)
language plpgsql security definer set search_path = public as $$
declare _l public.qr_logins;
begin
  if _secret is null or char_length(_secret) < 16 or char_length(_secret) > 200 then raise exception 'invalid_request'; end if;
  select * into _l from public.qr_logins where id = _id for update;
  if not found then raise exception 'qr_expired'; end if;
  if _l.secret_hash <> encode(sha256(convert_to(_secret, 'utf8')), 'hex') then raise exception 'invalid_request'; end if;
  if _l.status = 'pending' and _l.expires_at <= now() then return query select 'expired'::text, null::text; return; end if;
  if _l.status = 'approved' then
    update public.qr_logins set status = 'consumed', token_hash = null where id = _id;
    if _l.expires_at + interval '1 minute' < now() then return query select 'expired'::text, null::text; return; end if;
    return query select 'approved'::text, _l.token_hash;
    return;
  end if;
  return query select _l.status, null::text;
end;
$$;

revoke execute on function public.qr_login_create(text), public.qr_login_info(uuid), public.qr_login_authorize(uuid),
  public.qr_login_deny(uuid), public.qr_login_store(uuid, uuid, text), public.qr_login_poll(uuid, text) from public, anon, authenticated;
grant execute on function public.qr_login_create(text), public.qr_login_poll(uuid, text) to anon, authenticated;
grant execute on function public.qr_login_info(uuid), public.qr_login_authorize(uuid), public.qr_login_deny(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.qr_login_store(uuid, uuid, text) to service_role;
  end if;
end $$;
