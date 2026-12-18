// Edge Function: подтверждение входа на другом устройстве по QR.
// Вызывает телефон, где пользователь уже вошёл (JWT обязателен).
// 1) проверяет запрос от имени пользователя (qr_login_authorize),
// 2) создаёт одноразовую ссылку входа для его почты (service_role, только здесь),
// 3) кладёт хеш токена в qr_logins; браузер заберёт его один раз.
// service_role Supabase подставляет сам. В браузер он не попадает.

import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'unauthorized' }, 401)

  let id = ''
  try {
    id = String((await req.json())?.id ?? '')
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'bad_request' }, 400)

  const url = Deno.env.get('SUPABASE_URL')!
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
  const { data: u, error: ue } = await asUser.auth.getUser()
  if (ue || !u.user) return json({ error: 'unauthorized' }, 401)

  const { data: email, error: ae } = await asUser.rpc('qr_login_authorize', { _id: id })
  if (ae || typeof email !== 'string') {
    const m = ae?.message ?? ''
    if (m.includes('qr_expired')) return json({ error: 'qr_expired' }, 410)
    if (m.includes('account_banned')) return json({ error: 'account_banned' }, 403)
    console.error('qr_login_authorize failed', m)
    return json({ error: 'internal' }, 500)
  }

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: link, error: le } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  const hashed = link?.properties?.hashed_token
  if (le || !hashed) {
    console.error('generateLink failed', le?.message)
    return json({ error: 'internal' }, 500)
  }
  const { error: se } = await admin.rpc('qr_login_store', { _id: id, _user: u.user.id, _token_hash: hashed })
  if (se) return json({ error: se.message.includes('qr_expired') ? 'qr_expired' : 'internal' }, se.message.includes('qr_expired') ? 410 : 500)
  return json({ ok: true })
})
