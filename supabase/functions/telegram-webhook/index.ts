// Edge Function: вебхук Telegram-бота. Принимает платежи Telegram Stars.
//
// Деплой ОБЯЗАТЕЛЬНО без проверки JWT (Telegram не шлёт токен Supabase):
//   supabase functions deploy telegram-webhook --no-verify-jwt
// Защита вместо JWT: секретный заголовок X-Telegram-Bot-Api-Secret-Token.
//
// Секреты:
//   TELEGRAM_BOT_TOKEN      токен бота
//   TELEGRAM_WEBHOOK_SECRET длинная случайная строка (A-Z a-z 0-9 _ -), та же, что в setWebhook
//   APP_URL                 адрес сайта, например https://cardinal.pages.dev (для /terms)
// SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY Supabase подставляет сам.

import { createClient } from 'npm:@supabase/supabase-js@2'

const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? ''
const webhookSecret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET') ?? ''
const appUrl = Deno.env.get('APP_URL') ?? ''

// service_role: ключ только на сервере, в браузер он никогда не попадает
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function tg(method: string, payload: Record<string, unknown>): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) console.error(`telegram ${method} failed`, res.status, await res.text().catch(() => ''))
}

const TEXT_START =
  'Это платёжный бот Cardinal. Звёзды покупаются в приложении Cardinal: откройте «Кошелёк» и выберите пакет.'
const TEXT_SUPPORT =
  'Поддержка по платежам: напишите на адрес поддержки, указанный на сайте Cardinal, и приложите время платежа и ID платежа из чека. ' +
  'Поддержка Telegram не может помочь с покупками, сделанными через этого бота.'

interface TgUpdate {
  pre_checkout_query?: {
    id: string
    currency: string
    total_amount: number
    invoice_payload: string
  }
  message?: {
    chat: { id: number }
    text?: string
    successful_payment?: {
      currency: string
      total_amount: number
      invoice_payload: string
      telegram_payment_charge_id: string
    }
    refunded_payment?: {
      currency: string
      total_amount: number
      invoice_payload: string
      telegram_payment_charge_id: string
    }
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return new Response('ok')

  const header = req.headers.get('x-telegram-bot-api-secret-token') ?? ''
  if (!webhookSecret || !safeEqual(header, webhookSecret)) {
    return new Response('forbidden', { status: 403 })
  }

  let update: TgUpdate
  try {
    update = await req.json()
  } catch {
    return new Response('bad request', { status: 400 })
  }

  try {
    // 1. Перед списанием: на ответ у нас 10 секунд
    const pre = update.pre_checkout_query
    if (pre) {
      const { data, error } = await admin.rpc('check_star_purchase', {
        _payload: pre.invoice_payload,
        _currency: pre.currency,
        _tg_stars: pre.total_amount,
      })
      if (error) throw error
      if (data === true) {
        await tg('answerPreCheckoutQuery', { pre_checkout_query_id: pre.id, ok: true })
      } else {
        await tg('answerPreCheckoutQuery', {
          pre_checkout_query_id: pre.id,
          ok: false,
          error_message: 'Заказ не найден или уже оплачен. Создайте новый заказ в приложении Cardinal.',
        })
      }
      return new Response('ok')
    }

    const msg = update.message
    if (!msg) return new Response('ok')

    // 2. Деньги получены: начисляем звёзды (идемпотентно)
    const paid = msg.successful_payment
    if (paid) {
      const { error } = await admin.rpc('fulfill_star_purchase', {
        _payload: paid.invoice_payload,
        _charge_id: paid.telegram_payment_charge_id,
        _currency: paid.currency,
        _tg_stars: paid.total_amount,
      })
      if (error) {
        const permanent = error.message.includes('purchase_not_found') || error.message.includes('payment_mismatch')
        console.error(
          permanent ? 'MANUAL_REVIEW_NEEDED payment not credited' : 'fulfill failed, Telegram will retry',
          paid.telegram_payment_charge_id,
          paid.invoice_payload,
          error.message,
        )
        // постоянную ошибку повторять бессмысленно (нужен ручной разбор / возврат), временную Telegram повторит
        if (!permanent) return new Response('retry', { status: 500 })
      }
      return new Response('ok')
    }

    // 3. Возврат платежа: списываем начисленные звёзды
    const refunded = msg.refunded_payment
    if (refunded) {
      const { error } = await admin.rpc('refund_star_purchase', { _charge_id: refunded.telegram_payment_charge_id })
      if (error) {
        console.error('refund failed', refunded.telegram_payment_charge_id, error.message)
        return new Response('retry', { status: 500 })
      }
      return new Response('ok')
    }

    // 4. Команды, обязательные для платёжного бота
    const text = msg.text?.trim().toLowerCase() ?? ''
    if (text.startsWith('/start')) {
      await tg('sendMessage', { chat_id: msg.chat.id, text: TEXT_START })
    } else if (text.startsWith('/paysupport') || text.startsWith('/support') || text.startsWith('/help')) {
      await tg('sendMessage', { chat_id: msg.chat.id, text: TEXT_SUPPORT })
    } else if (text.startsWith('/terms')) {
      await tg('sendMessage', {
        chat_id: msg.chat.id,
        text: appUrl
          ? `Условия использования и возвратов: ${appUrl}/terms`
          : 'Условия использования доступны на сайте Cardinal.',
      })
    }
    return new Response('ok')
  } catch (e) {
    console.error('webhook error', e instanceof Error ? e.message : e)
    return new Response('error', { status: 500 })
  }
})
