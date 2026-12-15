import { useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import { Avatar } from './Avatar'
import { KindIcon } from './KindIcon'
import { VerifiedBadge } from './VerifiedBadge'
import { Overlay } from './Overlay'

interface Preview {
  chat_id: string
  kind: 'group' | 'channel'
  title: string
  description: string
  member_count: number
  is_verified: boolean
  is_member: boolean
  banned: boolean
}

/** Открывается по ссылке-приглашению /c/КОД */
export function JoinChatDialog({ code, onClose, onJoined }: { code: string; onClose: () => void; onJoined: (chatId: string) => void }) {
  const [p, setP] = useState<Preview | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void supabase.rpc('chat_preview', { _code: code }).then(({ data }) => {
      const row = (data as Preview[] | null)?.[0]
      if (row) setP({ ...row, member_count: Number(row.member_count) })
      else setMissing(true)
    })
  }, [code])

  async function join() {
    setBusy(true)
    const { data, error: e } = await supabase.rpc('join_chat_by_code', { _code: code })
    setBusy(false)
    if (e || !data) return setError(errText(e, 'Не удалось вступить'))
    onJoined(data as string)
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)', textAlign: 'center', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
        {missing && <p className="muted">Ссылка недействительна или была сброшена владельцем.</p>}
        {!p && !missing && <div className="skeleton" style={{ height: 120, width: '100%' }} />}
        {p && (
          <>
            <Avatar name={p.title} seed={p.chat_id} />
            <h2 className="name-line" style={{ justifyContent: 'center' }}>
              <KindIcon kind={p.kind} />
              {p.title} {p.is_verified && <VerifiedBadge />}
            </h2>
            <div className="muted">
              {p.member_count.toLocaleString('ru-RU')} {p.kind === 'channel' ? 'подписчиков' : 'участников'}
            </div>
            {p.description && <p className="post-body">{p.description}</p>}
            {p.banned && <p className="msg-error">Вас удалили из этого чата.</p>}
            {error && <p className="msg-error">{error}</p>}
          </>
        )}
        <div className="modal-actions" style={{ justifyContent: 'center' }}>
          <button className="btn" onClick={onClose}>
            Закрыть
          </button>
          {p && !p.banned && (
            <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => (p.is_member ? onJoined(p.chat_id) : void join())}>
              {p.is_member ? 'Открыть' : p.kind === 'channel' ? 'Подписаться' : 'Вступить'}
            </button>
          )}
        </div>
      </div>
    </Overlay>
  )
}
