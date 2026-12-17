import { useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { stars, type GiftModel } from '../lib/gifts'
import { supabase } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { Avatar } from './Avatar'
import { GiftArt } from './GiftArt'
import { Overlay } from './Overlay'
import { Icon } from './Icon'
import { Stars } from './Coin'

interface Props {
  /** Если получатель известен (из профиля) — выбор человека пропускается */
  to?: { id: string; display_name: string }
  initialModel?: string
  onClose: () => void
  onSent?: () => void
}

export function SendGiftDialog({ to, initialModel, onClose, onSent }: Props) {
  const [models, setModels] = useState<GiftModel[]>([])
  const [model, setModel] = useState<string | null>(initialModel ?? null)
  const [target, setTarget] = useState<{ id: string; display_name: string } | null>(to ?? null)
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Profile[]>([])
  const [message, setMessage] = useState('')
  const [hide, setHide] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => {
    void supabase
      .from('gift_models')
      .select('*')
      .eq('is_active', true)
      .order('sort')
      .then(({ data }) => setModels((data ?? []) as GiftModel[]))
  }, [])

  useEffect(() => {
    if (target || q.trim().length < 2) {
      setFound([])
      return
    }
    const t = setTimeout(() => {
      void supabase.rpc('search_users', { _q: q.trim() }).then(({ data }) => setFound((data ?? []) as Profile[]))
    }, 250)
    return () => clearTimeout(t)
  }, [q, target])

  const chosen = models.find((m) => m.id === model)

  async function send() {
    if (!chosen || !target) return
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('send_gift', { _to: target.id, _model: chosen.id, _message: message.trim() || null, _hide_sender: hide })
    setBusy(false)
    if (e) return setError(errText(e))
    setDone(true)
    onSent?.()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal thread" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>{done ? 'Подарок отправлен' : 'Подарить'}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>

        {done && chosen && target && (
          <div className="gift-done">
            <GiftArt model={chosen.id} size={140} />
            <p>
              «{chosen.name}» для <b>{target.display_name}</b> уже в его профиле.
            </p>
            <button className="btn btn-primary" onClick={onClose}>
              Готово
            </button>
          </div>
        )}

        {!done && (
          <>
            {!target ? (
              <>
                <input className="field" placeholder="Кому? Имя или @юзернейм" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
                {found.map((u) => (
                  <button key={u.id} className="user-row" onClick={() => setTarget({ id: u.id, display_name: u.display_name })}>
                    <Avatar name={u.display_name} seed={u.id} url={u.avatar_url} />
                    <span className="ellipsis">
                      <b>{u.display_name}</b> <span className="muted">@{u.username}</span>
                    </span>
                  </button>
                ))}
              </>
            ) : (
              <div className="chip-row">
                <span className="chip">
                  Кому: {target.display_name}
                  {!to && (
                    <button onClick={() => setTarget(null)} aria-label="Сменить получателя">
                      <Icon name="close" size={12} />
                    </button>
                  )}
                </span>
              </div>
            )}

            <div className="gift-grid">
              {models.map((m) => {
                const out = m.total_supply !== null && m.minted >= m.total_supply
                return (
                  <button key={m.id} className={`gift-card${model === m.id ? ' on' : ''}`} disabled={out} onClick={() => setModel(m.id)}>
                    <GiftArt model={m.id} size={72} />
                    <b>{m.name}</b>
                    <span className="muted">{out ? 'Распродан' : <Stars n={m.price_stars} />}</span>
                    {m.total_supply !== null && !out && <span className="gift-limited">осталось {stars(m.total_supply - m.minted)}</span>}
                  </button>
                )
              })}
            </div>

            {chosen && (
              <>
                <textarea className="field" rows={2} maxLength={200} placeholder="Добавьте сообщение (необязательно)" value={message} onChange={(e) => setMessage(e.target.value)} />
                <label className="check">
                  <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
                  <span>Скрыть, от кого подарок (получатель увидит только текст)</span>
                </label>
              </>
            )}
            {error && <p className="msg-error">{error}</p>}
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>
                Отмена
              </button>
              <button className="btn btn-primary" disabled={!chosen || !target || busy} aria-busy={busy} onClick={() => void send()}>
                {chosen ? <>Подарить за <Stars n={chosen.price_stars} /></> : 'Выберите подарок'}
              </button>
            </div>
          </>
        )}
      </div>
    </Overlay>
  )
}
