import { useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import type { Profile } from '../lib/types'
import { Avatar } from './Avatar'
import { Stars } from './Coin'
import { Icon } from './Icon'
import { Overlay } from './Overlay'

/** Передача улучшенного подарка другому человеку (25 звёзд) */
export function TransferGiftDialog({ giftId, giftName, onClose, onDone }: { giftId: number; giftName: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Profile[]>([])
  const [target, setTarget] = useState<Profile | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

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

  async function go() {
    if (!target) return
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('transfer_gift', { _gift: giftId, _to: target.id })
    setBusy(false)
    if (e) return setError(errText(e))
    toast.show(`«${giftName}» передан: ${target.display_name}`)
    onDone()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Передать подарок</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Передача стоит <Stars n={25} />. Это не продажа: рейтинг дарителя не страдает.
        </p>
        {!target ? (
          <>
            <input className="field" autoFocus placeholder="Имя или @юзернейм" value={q} onChange={(e) => setQ(e.target.value)} />
            {found.map((u) => (
              <button key={u.id} className="user-row" onClick={() => setTarget(u)}>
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
              <button onClick={() => setTarget(null)} aria-label="Сменить получателя">
                <Icon name="close" size={12} />
              </button>
            </span>
          </div>
        )}
        {error && <p className="msg-error">{error}</p>}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" disabled={!target || busy} aria-busy={busy} onClick={() => void go()}>
            Передать
          </button>
        </div>
      </div>
    </Overlay>
  )
}
