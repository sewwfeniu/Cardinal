import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { errText } from '../lib/api'
import { normalizeGift, RARITY_LABEL, stars, type Gift, type GiftEvent } from '../lib/gifts'
import { supabase } from '../lib/supabase'
import { GiftArt } from './GiftArt'
import { Icon } from './Icon'
import { Overlay } from './Overlay'
import { useToast } from '../lib/toast'

interface Props {
  gift: Gift
  onClose: () => void
  /** вызывается после любого изменения (покупка, улучшение и т.п.) */
  onChanged: () => void
}

const EVENT_LABEL: Record<string, string> = { sent: 'Подарен', upgraded: 'Улучшен', sold: 'Продан', converted: 'Обменян' }

export function GiftDialog({ gift: initial, onClose, onChanged }: Props) {
  const { profile } = useAuth()
  const toast = useToast()
  const [revealKey, setRevealKey] = useState(0)
  const [g, setG] = useState(initial)
  const [history, setHistory] = useState<GiftEvent[]>([])
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mine = profile?.id === g.owner_id

  const loadHistory = useCallback(async () => {
    const { data } = await supabase.rpc('gift_history', { _gift: g.id })
    setHistory((data ?? []) as GiftEvent[])
  }, [g.id])
  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  async function run(fn: () => PromiseLike<{ error: { message?: string } | null; data?: unknown }>, after?: (data: unknown) => void, closeAfter = false, okText?: string) {
    setBusy(true)
    setError('')
    const { error: e, data } = await fn()
    setBusy(false)
    if (e) return setError(errText(e))
    after?.(data)
    if (okText) toast.show(okText)
    onChanged()
    if (closeAfter) onClose()
    else void loadHistory()
  }

  const upgrade = () =>
    run(
      () => supabase.rpc('upgrade_gift', { _gift: g.id }),
      (d) => {
        const row = (Array.isArray(d) ? d[0] : d) as Record<string, unknown> | null
        if (row) setG({ ...g, ...normalizeGift({ ...g, ...row, model_name: g.model_name }), upgraded: true })
        setRevealKey((k) => k + 1)
      },
      false,
      'Подарок улучшен',
    )
  const convert = () => {
    if (!window.confirm(`Обменять подарок на ${stars(Math.floor(g.base_price * 0.7))} звёзд? Он исчезнет.`)) return
    return run(() => supabase.rpc('convert_gift', { _gift: g.id }), undefined, true, 'Подарок обменян на звёзды')
  }
  const sell = () => {
    const p = Math.floor(Number(price))
    if (!p || p < 10) return setError('Цена: от 10 звёзд')
    return run(() => supabase.rpc('gift_list_for_sale', { _gift: g.id, _price: p }), () => setG({ ...g, listed_price: p }), false, 'Выставлено на продажу')
  }
  const unlist = () => run(() => supabase.rpc('gift_unlist', { _gift: g.id }), () => setG({ ...g, listed_price: null }), false, 'Снято с продажи')
  const buy = () => run(() => supabase.rpc('gift_buy', { _gift: g.id, _max_price: g.listed_price }), undefined, true, 'Подарок куплен')
  const flags = (hidden: boolean | null, pinned: boolean | null) =>
    run(
      () => supabase.rpc('gift_set_flags', { _gift: g.id, _hidden: hidden, _pinned: pinned }),
      () => setG({ ...g, hidden: hidden ?? g.hidden, pinned: hidden ? false : (pinned ?? g.pinned) }),
    )

  const title = g.upgraded ? `${g.model_name} #${g.serial}` : g.model_name

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>

        <div className="gift-hero" key={revealKey}>
          <GiftArt model={g.model_id} backdrop={g.backdrop} pattern={g.pattern} rarity={g.rarity} size={170} reveal={revealKey > 0} />
        </div>

        <dl className="gift-facts">
          <dt>Владелец</dt>
          <dd>
            {g.owner_name} <span className="muted">@{g.owner_username}</span>
          </dd>
          {g.sender_name && (
            <>
              <dt>От кого</dt>
              <dd>{g.sender_name}</dd>
            </>
          )}
          {g.hide_sender && !g.sender_name && (
            <>
              <dt>От кого</dt>
              <dd className="muted">скрыто</dd>
            </>
          )}
          <dt>Номер</dt>
          <dd>
            {g.serial}
            {g.total_supply ? ` из ${stars(g.total_supply)}` : ''}
          </dd>
          {g.upgraded && g.rarity && (
            <>
              <dt>Редкость</dt>
              <dd className={`rar-text rar-${g.rarity}`}>{RARITY_LABEL[g.rarity]}</dd>
            </>
          )}
          <dt>Цена в магазине</dt>
          <dd>{stars(g.base_price)} ★</dd>
        </dl>
        {g.message && <blockquote className="gift-note">{g.message}</blockquote>}
        {error && <p className="msg-error">{error}</p>}

        {mine && !g.upgraded && (
          <div className="stack">
            <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void upgrade()}>
              Улучшить за {stars(g.upgrade_cost)} ★
            </button>
            <p className="muted small">Улучшение даёт уникальный фон, узор и редкость. Улучшенный подарок можно продавать на маркетплейсе.</p>
            <button className="btn" disabled={busy} aria-busy={busy} onClick={() => void convert()}>
              Обменять на {stars(Math.floor(g.base_price * 0.7))} ★
            </button>
          </div>
        )}

        {mine && g.upgraded && !g.listed_price && (
          <div className="row-2">
            <input className="field" inputMode="numeric" placeholder="Цена в звёздах" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))} />
            <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void sell()}>
              Продать
            </button>
          </div>
        )}
        {mine && g.listed_price && (
          <div className="stack">
            <p>
              Выставлен за <b>{stars(g.listed_price)} ★</b> (вам придёт {stars(g.listed_price - Math.ceil(g.listed_price * 0.1))} ★, комиссия 10%)
            </p>
            <button className="btn" disabled={busy} aria-busy={busy} onClick={() => void unlist()}>
              Снять с продажи
            </button>
          </div>
        )}
        {mine && !g.listed_price && (
          <div className="row-2">
            <button className="btn" disabled={busy} aria-busy={busy} onClick={() => void flags(null, !g.pinned)}>
              {g.pinned ? 'Открепить' : 'Закрепить'}
            </button>
            <button className="btn" disabled={busy} aria-busy={busy} onClick={() => void flags(!g.hidden, null)}>
              {g.hidden ? 'Показать в профиле' : 'Скрыть из профиля'}
            </button>
          </div>
        )}

        {!mine && g.listed_price && (
          <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void buy()}>
            Купить за {stars(g.listed_price)} ★
          </button>
        )}

        {history.length > 0 && (
          <>
            <h3 className="sub-h">История</h3>
            <ul className="gift-history">
              {history.map((h, i) => (
                <li key={i}>
                  <b>{EVENT_LABEL[h.kind]}</b>
                  <span className="muted">
                    {h.kind === 'sent' && ` · ${h.from_name ?? 'скрыто'} → ${h.to_name ?? ''}`}
                    {h.kind === 'sold' && ` · ${h.from_name ?? ''} → ${h.to_name ?? ''} за ${stars(h.price ?? 0)} ★`}
                    {' · '}
                    {new Date(h.created_at).toLocaleDateString('ru-RU')}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Overlay>
  )
}
