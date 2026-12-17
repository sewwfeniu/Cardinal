import { useCallback, useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import type { StarPackage, Wallet, WalletTx } from '../lib/types'
import { Overlay } from './Overlay'
import { SendCrestPicker } from './SendCrestPicker'

interface Props {
  userId: string
  onClose: () => void
}

const KIND_LABEL: Record<WalletTx['kind'], string> = {
  purchase: 'Покупка звёзд',
  refund: 'Возврат платежа',
  exchange_stars_to_crest: 'Обмен звёзд на crest',
  exchange_crest_to_stars: 'Обмен crest на звёзды',
  admin_adjust: 'Корректировка',
  gift_send: 'Подарок отправлен',
  gift_upgrade: 'Улучшение подарка',
  gift_convert: 'Обмен подарка на звёзды',
  market_buy: 'Покупка на маркете',
  market_sale: 'Продажа на маркете',
  number_buy: 'Покупка номера',
  crest_send: 'Перевод crest',
  crest_receive: 'Получен перевод crest',
  gift_transfer: 'Передача подарка',
  design_buy: 'Дизайн карты',
}

function fmt(n: number, max = 6): string {
  return Number(n).toLocaleString('ru-RU', { maximumFractionDigits: max })
}

function humanizeRpcError(message: string): string {
  if (message.includes('invalid_amount')) return 'Некорректная сумма. Минимум — 1 звезда (0,001 crest), после комиссии должна остаться хотя бы 1 звезда.'
  return errText({ message }, 'Операция не выполнена. Попробуйте ещё раз.')
}

async function invoiceErrorText(error: unknown): Promise<string> {
  let code = ''
  try {
    const ctx = (error as { context?: Response } | null)?.context
    if (ctx) code = ((await ctx.json()) as { error?: string })?.error ?? ''
  } catch {
    code = ''
  }
  if (code === 'too_many_pending') return 'Слишком много неоплаченных заказов. Подождите немного.'
  if (code === 'bot_not_configured') return 'Оплата пока не настроена на сервере.'
  if (code === 'telegram_error') return 'Telegram не создал счёт. Попробуйте позже.'
  if (code === 'unauthorized') return 'Войдите заново и повторите.'
  return 'Не удалось создать счёт. Попробуйте ещё раз.'
}

export function WalletDialog({ userId, onClose }: Props) {
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [packages, setPackages] = useState<StarPackage[]>([])
  const [txs, setTxs] = useState<WalletTx[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [buying, setBuying] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [mode, setMode] = useState<'toCrest' | 'toStars'>('toCrest')
  const [amount, setAmount] = useState('')
  const [exchanging, setExchanging] = useState(false)
  const [quote, setQuote] = useState<{ fee_percent: number; fee: number; net: number } | null>(null)

  const reload = useCallback(async () => {
    const [w, p, t] = await Promise.all([
      supabase.from('wallets').select('*').eq('user_id', userId).maybeSingle(),
      supabase.from('star_packages').select('*').order('sort'),
      supabase.from('wallet_transactions').select('*').order('id', { ascending: false }).limit(20),
    ])
    if (w.error || p.error || t.error) {
      setError('Не удалось загрузить кошелёк')
    } else {
      setError('')
      setWallet((w.data as Wallet | null) ?? { user_id: userId, stars: 0, crest: 0, updated_at: '' })
      setPackages((p.data ?? []) as StarPackage[])
      setTxs((t.data ?? []) as WalletTx[])
    }
    setLoading(false)
  }, [userId])

  useEffect(() => {
    void reload()
    // баланс обновляется сам, как только сервер получил оплату
    const channel = supabase
      .channel(`wallet:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wallets', filter: `user_id=eq.${userId}` }, () => {
        void reload()
      })
      .subscribe()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      void supabase.removeChannel(channel)
    }
  }, [userId, reload])

  async function buy(pkg: StarPackage) {
    if (buying) return
    setBuying(pkg.id)
    setError('')
    setInfo('')
    const { data, error: fnError } = await supabase.functions.invoke('create-star-invoice', {
      body: { package_id: pkg.id },
    })
    setBuying(null)
    const url = (data as { url?: string } | null)?.url
    if (fnError || !url) {
      setError(await invoiceErrorText(fnError))
      return
    }
    window.open(url, '_blank', 'noopener')
    setInfo('Счёт открыт в Telegram. Оплатите его — баланс обновится здесь автоматически.')
  }

  const parsed = Number(amount.replace(',', '.'))
  const valid = amount.trim() !== '' && Number.isFinite(parsed) && parsed > 0

  useEffect(() => {
    setQuote(null)
    if (mode !== 'toStars' || !valid) return
    let cancelled = false
    const t = setTimeout(() => {
      void supabase.rpc('crest_to_stars_quote', { _crest: parsed }).then(({ data }) => {
        if (cancelled) return
        const row = (Array.isArray(data) ? data[0] : data) as { fee_percent: number; fee: number; net: number } | undefined
        setQuote(row ?? null)
      })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [mode, valid, parsed])
  const preview = !valid
    ? null
    : mode === 'toCrest'
      ? `${fmt(parsed)} звёзд → ${fmt(parsed / 1000)} crest`
      : quote
        ? `${fmt(parsed)} crest = ${fmt(parsed * 1000, 0)} звёзд − комиссия ${fmt(Number(quote.fee_percent), 2)}% (${fmt(Number(quote.fee), 0)}) = вы получите ${fmt(Number(quote.net), 0)} звёзд`
        : `${fmt(parsed)} crest → …`

  async function exchange() {
    if (!valid || exchanging) return
    setError('')
    setInfo('')
    if (mode === 'toCrest' && !Number.isInteger(parsed)) {
      setError('Звёзд можно обменять только целое число.')
      return
    }
    if (mode === 'toStars' && !Number.isInteger(Math.round(parsed * 1000 * 1e6) / 1e6)) {
      setError('Crest можно обменять с точностью до 0,001 (это 1 звезда).')
      return
    }
    setExchanging(true)
    const { error: rpcError } =
      mode === 'toCrest'
        ? await supabase.rpc('exchange_stars_to_crest', { _stars: parsed })
        : await supabase.rpc('exchange_crest_to_stars', { _crest: parsed })
    setExchanging(false)
    if (rpcError) {
      setError(humanizeRpcError(rpcError.message))
      return
    }
    setAmount('')
    setInfo('Обмен выполнен.')
    await reload()
  }

  return (
    <>
    <Overlay onClose={onClose}>
      <div className="glass-strong modal wallet" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <h2>Кошелёк</h2>

        {loading ? (
          <p className="muted">Загрузка…</p>
        ) : (
          <>
            <div className="wallet-balances">
              <div className="glass balance">
                <div className="muted">Звёзды</div>
                <div className="balance-value">{fmt(wallet?.stars ?? 0, 0)}</div>
              </div>
              <div className="glass balance">
                <div className="muted">Crest</div>
                <div className="balance-value">{fmt(wallet?.crest ?? 0, 3)}</div>
              </div>
            </div>
            <p className="hint" style={{ margin: 0 }}>1 crest = 1000 звёзд. Crest существует только внутри Cardinal. Обмен звёзд на crest без комиссии, обратно — комиссия от 4% до 15% в зависимости от суммы.</p>

            <button className="btn btn-primary" onClick={() => setPicking(true)}>
              Отправить crest
            </button>

            <h3 className="section-title">Купить звёзды</h3>
            <div className="pkg-grid">
              {packages.map((p) => (
                <button key={p.id} className="pkg glass" disabled={buying !== null} onClick={() => void buy(p)}>
                  <span className="pkg-stars">{fmt(p.stars, 0)}</span>
                  <span className="pkg-price">{buying === p.id ? 'Создаём счёт…' : `${fmt(p.tg_stars, 0)} Telegram Stars`}</span>
                </button>
              ))}
            </div>
            <p className="hint" style={{ margin: 0 }}>100 звёзд Cardinal = 50 Telegram Stars. Оплата проходит в Telegram.</p>

            <h3 className="section-title">Обмен</h3>
            <div className="seg glass">
              <button type="button" className={mode === 'toCrest' ? 'on' : ''} onClick={() => { setMode('toCrest'); setAmount('') }}>
                Звёзды → crest
              </button>
              <button type="button" className={mode === 'toStars' ? 'on' : ''} onClick={() => { setMode('toStars'); setAmount('') }}>
                Crest → звёзды
              </button>
            </div>
            <input
              className="field"
              inputMode="decimal"
              placeholder={mode === 'toCrest' ? 'Сколько звёзд обменять' : 'Сколько crest обменять'}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            {preview && <p className="muted" style={{ margin: 0 }}>{preview}</p>}
            <button className="btn btn-primary" disabled={!valid || exchanging} onClick={() => void exchange()}>
              {exchanging ? 'Обмениваем…' : 'Обменять'}
            </button>

            {txs.length > 0 && (
              <>
                <h3 className="section-title">История</h3>
                <div className="tx-list">
                  {txs.map((t) => (
                    <div key={t.id} className="tx-row">
                      <div>
                        <div>{KIND_LABEL[t.kind]}</div>
                        {t.ref && (t.kind === 'exchange_crest_to_stars' || t.kind === 'admin_adjust') && (
                          <div className="muted" style={{ fontSize: 12 }}>{t.ref}</div>
                        )}
                        <div className="muted" style={{ fontSize: 12 }}>
                          {new Date(t.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                      <div className={`tx-amount ${t.amount >= 0 ? 'plus' : 'minus'}`}>
                        {t.amount >= 0 ? '+' : '−'}
                        {fmt(Math.abs(t.amount), t.currency === 'crest' ? 3 : 0)} {t.currency === 'crest' ? 'crest' : 'зв.'}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        {error && <p className="msg-error">{error}</p>}
        {info && <p className="msg-ok">{info}</p>}

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </Overlay>
    {picking && <SendCrestPicker onClose={() => { setPicking(false); void reload() }} />}
    </>
  )
}
