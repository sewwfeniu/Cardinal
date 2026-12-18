import { useState } from 'react'
import { errText } from '../lib/api'
import { useCard } from '../lib/card'
import { supabase } from '../lib/supabase'
import { CardDesignsDialog } from './CardDesignsDialog'
import { CardFace } from './CardFace'
import { Overlay } from './Overlay'
import { SendCrestDialog } from './SendCrestDialog'

interface Props {
  user: { id: string; display_name: string; username: string; avatar_url: string | null; is_verified: boolean }
  /** баланс показываем только владельцу карты */
  balance?: number
  self: boolean
  onClose: () => void
  onOpenWallet?: () => void
  onChanged?: () => void
}

/** Виртуальная карта Cardinal: баланс crest, имя и юзернейм, дизайн, скрытие, перевод */
export function CrestCardDialog({ user, balance, self, onClose, onOpenWallet, onChanged }: Props) {
  const [sending, setSending] = useState(false)
  const [designs, setDesigns] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { card, reload } = useCard(user.id)
  const shown = card?.show_card ?? true

  async function toggle() {
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('set_show_card', { _show: !shown })
    setBusy(false)
    if (e) return setError(errText(e))
    reload()
    onChanged?.()
  }

  return (
    <>
      {!designs && (
        <Overlay onClose={onClose} variant="card">
          <div className="card-stage" onClick={(e) => e.stopPropagation()}>
            <CardFace user={user} design={card?.design} balance={self ? balance : undefined} />
            {self ? (
              <div className="card-panel glass-strong">
                <label className="switch-row">
                  <span>
                    <b>Показывать карту в профиле</b>
                    <span className="muted block">{shown ? 'Другие видят карту без баланса' : 'Карта скрыта от других'}</span>
                  </span>
                  <input type="checkbox" checked={shown} disabled={busy || card === null} onChange={() => void toggle()} />
                </label>
                {error && <p className="msg-error">{error}</p>}
                <div className="modal-actions">
                  <button className="btn" onClick={() => setDesigns(true)}>
                    Дизайны
                  </button>
                  {onOpenWallet && (
                    <button className="btn btn-primary" onClick={onOpenWallet}>
                      Кошелёк
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="card-panel glass-strong">
                <button className="btn btn-primary" onClick={() => setSending(true)}>
                  Отправить
                </button>
                <p className="muted small" style={{ margin: 0, textAlign: 'center' }}>Комиссия перевода 3%</p>
              </div>
            )}
          </div>
        </Overlay>
      )}
      {sending && <SendCrestDialog to={{ id: user.id, display_name: user.display_name }} onClose={() => setSending(false)} />}
      {designs && (
        <CardDesignsDialog
          user={user}
          balance={balance ?? 0}
          onClose={() => setDesigns(false)}
          onChanged={() => {
            reload()
            onChanged?.()
          }}
        />
      )}
    </>
  )
}
