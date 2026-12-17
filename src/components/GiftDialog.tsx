import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { errText } from '../lib/api'
import { BACKDROP_LABEL, normalizeGift, PATTERN_LABEL, pmText, RARITY_LABEL, stars, VARIANT_LABEL, type Gift, type GiftEvent } from '../lib/gifts'
import { invalidateBadge } from '../lib/badges'
import { supabase } from '../lib/supabase'
import { GiftArt } from './GiftArt'
import { Icon } from './Icon'
import { Overlay } from './Overlay'
import { TransferGiftDialog } from './TransferGiftDialog'
import { useToast } from '../lib/toast'
import { Stars } from './Coin'

interface Props {
  gift: Gift
  onClose: () => void
  /** вызывается после любого изменения (покупка, улучшение и т.п.) */
  onChanged: () => void
}

const EVENT_LABEL: Record<string, string> = { sent: 'Подарен', upgraded: 'Улучшен', sold: 'Продан', converted: 'Обменян', transferred: 'Передан' }

export function GiftDialog({ gift: initial, onClose, onChanged }: Props) {
  const { profile } = useAuth()
  const toast = useToast()
  const [revealKey, setRevealKey] = useState(0)
  const [g, setG] = useState(initial)
  const [history, setHistory] = useState<GiftEvent[]>([])
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [fee, setFee] = useState(10)
  const [transferring, setTransferring] = useState(false)
  const [error, setError] = useState('')
  const [value, setValue] = useState<number | null>(null)
  const mine = profile?.id === g.owner_id

  const loadHistory = useCallback(async () => {
    const { data } = await supabase.rpc('gift_history', { _gift: g.id })
    setHistory((data ?? []) as GiftEvent[])
  }, [g.id])
  useEffect(() => {
    void loadHistory()
  }, [loadHistory])
  useEffect(() => {
    if (!g.upgraded) return
    void supabase.rpc('gift_value', { _gift: g.id }).then(({ data }) => {
      if (data !== null && data !== undefined) setValue(Number(data))
    })
  }, [g.id, g.upgraded])
  useEffect(() => {
    if (!profile || profile.id !== g.owner_id) return
    void supabase.rpc('market_fee_pct', { _uid: profile.id }).then(({ data }) => {
      if (typeof data === 'number') setFee(data)
    })
  }, [profile, g.owner_id])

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
  const sellSystem = () => {
    if (!window.confirm('Продать подарок системе сразу? Комиссии нет, но выплата меньше рыночной: 70% от потраченного на него и не больше 70% от цены, за которую вы его получили. Подарок исчезнет.')) return
    return run(
      () => supabase.rpc('gift_sell_system', { _gift: g.id }),
      (d) => toast.show(`Продано системе за ${stars(Number(d))} звёзд`),
      true,
    )
  }
  const sell = () => {
    const p = Math.floor(Number(price))
    if (!p || p < 10) return setError('Цена: от 10 звёзд')
    return run(() => supabase.rpc('gift_list_for_sale', { _gift: g.id, _price: p }), () => setG({ ...g, listed_price: p }), false, 'Выставлено на продажу')
  }
  const unlist = () => run(() => supabase.rpc('gift_unlist', { _gift: g.id }), () => setG({ ...g, listed_price: null }), false, 'Снято с продажи')
  const buy = () => run(() => supabase.rpc('gift_buy', { _gift: g.id, _max_price: g.listed_price }), undefined, true, 'Подарок куплен')
  const toggleStatus = () =>
    run(
      () => supabase.rpc('set_status_gift', { _gift: g.is_status ? null : g.id }),
      () => {
        setG({ ...g, is_status: !g.is_status, hidden: false })
        if (profile) invalidateBadge(profile.id)
      },
      false,
      g.is_status ? 'Статус убран' : 'Подарок теперь у вашего имени',
    )
  const flags = (hidden: boolean | null, pinned: boolean | null) =>
    run(
      () => supabase.rpc('gift_set_flags', { _gift: g.id, _hidden: hidden, _pinned: pinned }),
      () => setG({ ...g, hidden: hidden ?? g.hidden, pinned: hidden ? false : (pinned ?? g.pinned) }),
    )

  const title = g.upgraded ? `${g.model_name} #${g.serial}` : g.model_name

  return (
    <>
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>

        <div className="gift-hero" key={revealKey}>
          <GiftArt model={g.model_id} backdrop={g.backdrop} pattern={g.pattern} variant={g.variant} rarity={g.rarity} size={170} reveal={revealKey > 0} />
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
          {g.upgraded && g.variant && (
            <>
              <dt>Модель</dt>
              <dd>
                {VARIANT_LABEL[g.variant] ?? g.variant} <span className="pm">{pmText(g.variant_pm)}</span>
              </dd>
              <dt>Фон</dt>
              <dd>
                {BACKDROP_LABEL[g.backdrop ?? ''] ?? g.backdrop} <span className="pm">{pmText(g.backdrop_pm)}</span>
              </dd>
              <dt>Узор</dt>
              <dd>
                {PATTERN_LABEL[g.pattern ?? ''] ?? g.pattern} <span className="pm">{pmText(g.pattern_pm)}</span>
              </dd>
            </>
          )}
          {g.upgraded && value !== null && (
            <>
              <dt>Оценка</dt>
              <dd>
                <Stars n={value} /> <span className="pm">по редкости</span>
              </dd>
            </>
          )}
          <dt>Цена в магазине</dt>
          <dd><Stars n={g.base_price} /></dd>
        </dl>
        {g.message && <blockquote className="gift-note">{g.message}</blockquote>}
        {g.upgraded && <p className="muted small" style={{ margin: 0 }}>Оценка — ориентир по редкости. Реальную цену определяет рынок: редкий подарок может стоить намного больше или меньше оценки.</p>}
        {error && <p className="msg-error">{error}</p>}

        {mine && !g.upgraded && (
          <div className="stack">
            <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void upgrade()}>
              Улучшить за <Stars n={g.upgrade_cost} />
            </button>
            <p className="muted small">Улучшение даёт уникальный фон, узор и редкость. Улучшенный подарок можно продавать на маркетплейсе.</p>
            <button className="btn" disabled={busy} aria-busy={busy} onClick={() => void convert()}>
              Обменять на <Stars n={Math.floor(g.base_price * 0.7)} />
            </button>
            <p className="muted small">Обменять обычный подарок на звёзды можно в течение 14 дней после получения.</p>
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
              Выставлен за <b><Stars n={g.listed_price} /></b> (вам придёт <Stars n={g.listed_price - Math.ceil((g.listed_price * fee) / 100)} />, комиссия {fee}%)
            </p>
            <button className="btn" disabled={busy} aria-busy={busy} onClick={() => void unlist()}>
              Снять с продажи
            </button>
          </div>
        )}
        {mine && g.upgraded && !g.listed_price && (
          <button className="btn" disabled={busy} aria-busy={busy} onClick={() => void sellSystem()}>
            Продать системе сразу
          </button>
        )}
        {mine && g.upgraded && !g.listed_price && (
          <div className="row-2">
            <button className="btn" disabled={busy} onClick={() => void toggleStatus()}>
              {g.is_status ? 'Убрать из статуса' : 'Сделать статусом'}
            </button>
            <button className="btn" disabled={busy} onClick={() => setTransferring(true)}>
              Передать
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
            Купить за <Stars n={g.listed_price} />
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
                    {h.kind === 'sold' && ` · ${h.from_name ?? ''} → ${h.to_name ?? ''} за ${stars(h.price ?? 0)} зв.`}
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
    {transferring && <TransferGiftDialog giftId={g.id} giftName={title} onClose={() => setTransferring(false)} onDone={() => { setTransferring(false); onChanged(); onClose() }} />}
    </>
  )
}
