import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { Avatar } from './Avatar'
import { VerifiedBadge } from './VerifiedBadge'

interface Props {
  onClose: () => void
  onOpened: (chatId: string) => void
}

export function NewChatDialog({ onClose, onOpened }: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Profile[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setResults([])
      return
    }
    let cancelled = false
    setSearching(true)
    const t = setTimeout(() => {
      void supabase.rpc('search_users', { _q: q }).then(({ data, error: e }) => {
        if (cancelled) return
        setSearching(false)
        if (e) setError('Поиск не удался')
        else {
          setError('')
          setResults((data ?? []) as Profile[])
        }
      })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [query])

  async function open(user: Profile) {
    const { data, error: e } = await supabase.rpc('start_direct_chat', { _other: user.id })
    if (e || !data) {
      setError('Не удалось открыть чат')
      return
    }
    onOpened(data as string)
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <h2>Новый чат</h2>
        <input
          className="field"
          autoFocus
          placeholder="Юзернейм или имя"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {error && <p className="msg-error">{error}</p>}
        {searching && <p className="muted">Ищем…</p>}
        {!searching && query.trim().length >= 2 && results.length === 0 && !error && (
          <p className="muted">Никого не нашли</p>
        )}
        {results.map((u) => (
          <div key={u.id} className="result-item" onClick={() => void open(u)}>
            <Avatar name={u.display_name} seed={u.id} url={u.avatar_url} system={u.is_system} />
            <div>
              <div style={{ fontWeight: 650 }} className="name-line">
                <span className="ellipsis">{u.display_name}</span>
                {u.is_verified && <VerifiedBadge size={15} />}
              </div>
              <div className="muted">@{u.username}</div>
            </div>
          </div>
        ))}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </div>
  )
}
