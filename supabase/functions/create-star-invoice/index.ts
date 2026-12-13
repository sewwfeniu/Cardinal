// Edge Function: создаёт заказ на покупку звёзд и возвращает ссылку на оплату в Telegram Stars.
// Вызывается из приложения вошедшим пользователем (JWT проверяется).
//
// Секреты (supabase secrets set ...):
//   TELEGRAM_BOT_TOKEN — токен бота от @BotFather
// SUPABASE_URL и SUPABASE_ANON_KEY Supabase подставляет сам.

import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'unauthorized' }, 401)

  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN')
  if (!botToken) return json({ error: 'bot_not_configured' }, 500)

  let packageId = ''
  try {
    const body = await req.json()
    packageId = String(body?.package_id ?? '')
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  if (!packageId || packageId.length > 32) return json({ error: 'bad_request' }, 400)

  // клиент действует от имени пользователя: RLS и auth.uid() работают как обычно
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
  })

  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401)

  const { data, error } = await supabase.rpc('create_star_purchase', { _package_id: packageId })
  if (error) {
    if (error.message.includes('package_not_found')) return json({ error: 'package_not_found' }, 404)
    if (error.message.includes('too_many_pending')) return json({ error: 'too_many_pending' }, 429)
    console.error('create_star_purchase failed', error.message)
    return json({ error: 'internal' }, 500)
  }

  const order = Array.isArray(data) ? data[0] : data
  if (!order?.payload) return json({ error: 'internal' }, 500)

  const tg = await fetch(`https://api.telegram.org/bot${botToken}/createInvoiceLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `${order.stars} звёзд Cardinal`,
      description: `Пополнение баланса Cardinal: ${order.stars} звёзд`,
      payload: order.payload,
      provider_token: '', // для цифровых товаров за Telegram Stars токен провайдера пустой
      currency: 'XTR',
      prices: [{ label: `${order.stars} звёзд`, amount: order.tg_stars }], // для XTR ровно одна позиция
    }),
  })
  const result = await tg.json().catch(() => null)
  if (!result?.ok) {
    console.error('createInvoiceLink failed', JSON.stringify(result))
    return json({ error: 'telegram_error' }, 502)
  }

  return json({ url: result.result, payload: order.payload })
})
