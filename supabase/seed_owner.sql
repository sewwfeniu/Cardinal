-- Аккаунт владельца (Создатель, чёрная галочка и значок «Мажор»).
-- 1) Зарегистрируйтесь в приложении обычным способом (почта + пароль + код).
-- 2) Замените ВАШ_EMAIL ниже на свою почту и выполните скрипт в Supabase → SQL Editor.
-- Скрипт запускается только вручную; из приложения «создателем» стать нельзя.
do $$
declare _u uuid;
begin
  select id into _u from auth.users where lower(email) = lower('ВАШ_EMAIL');
  if _u is null then raise exception 'Пользователь с такой почтой не найден: сначала зарегистрируйтесь'; end if;
  insert into public.user_roles (user_id, role) values (_u, 'creator') on conflict do nothing;
  update public.profiles set is_verified = true, verified_style = 'black', major = true where id = _u;
  -- Числовой публичный ID из одних шестёрок (UUID аккаунта изменить нельзя, это внутренний ключ Supabase)
  if exists (select 1 from public.profiles where public_id = 666666666 and id <> _u) then raise exception 'ID 666666666 уже занят'; end if;
  update public.profiles set public_id = 666666666 where id = _u;
  raise notice 'Готово: % теперь Создатель, ID 666666666', _u;
end $$;
