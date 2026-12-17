import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { Avatar } from './Avatar'
import { Icon } from './Icon'
import { Overlay } from './Overlay'
import { SendCrestDialog } from './SendCrestDialog'
import { Badges } from './VerifiedBadge'

/** Кому отправить crest: поиск по имени или @юзернейму, затем окно перевода */
export function SendCrestPicker({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  const [list, setList] = useState<Profile[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [to, setTo] = useState<Profile | null>(null)

  useEffect(() => {
    const term = q.trim().replace(/^@/, '')
    if (term.length < 2) {
      setList([])
      return
    }
    let cancelled = false
    setBusy(true)
    const t = setTimeout(() => {
      void supabase.rpc('search_users', { _q: term }).then(({ data, error: e }) => {
        if (cancelled) return
        setBusy(false)
        if (e) return setError('Поиск не удался')
        setError('')
        setList((data ?? []) as Profile[])
      })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [q])

  if (to) return <SendCrestDialog to={{ id: to.id, display_name: to.display_name }} onClose={onClose} />

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Кому отправить crest</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        <input className="field" autoFocus placeholder="Имя или @юзернейм" value={q} onChange={(e) => setQ(e.target.value)} />
        {error && <p className="msg-error">{error}</p>}
        <div className="menu-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
          {list.map((u) => (
            <button key={u.id} className="menu-item" onClick={() => setTo(u)}>
              <span className="menu-label">
                <Avatar name={u.display_name} seed={u.id} url={u.avatar_url} small />
                <span>
                  {u.display_name} <Badges userId={u.id} verified={u.is_verified} size={14} />
                  <span className="muted block">@{u.username}</span>
                </span>
              </span>
            </button>
          ))}
          {!busy && q.trim().length >= 2 && list.length === 0 && !error && <p className="muted" style={{ padding: 8 }}>Никого не найдено</p>}
        </div>
      </div>
    </Overlay>
  )
}
