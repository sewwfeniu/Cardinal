import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { Crest, CrestIcon } from './Coin'
import { Overlay } from './Overlay'
import { Icon } from './Icon'

const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 3 })

/** Комиссия 3% (не меньше 0,001), как в базе данных; сгорает */
export function transferFee(amount: number): number {
  return Math.max(0.001, Math.ceil(amount * 0.03 * 1000 - 1e-9) / 1000)
}

export function SendCrestDialog({ to, onClose }: { to: { id: string; display_name: string }; onClose: () => void }) {
  const { profile } = useAuth()
  const toast = useToast()
  const [text, setText] = useState('')
  const [balance, setBalance] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!profile) return
    void supabase
      .from('wallets')
      .select('crest')
      .eq('user_id', profile.id)
      .maybeSingle()
      .then(({ data }) => setBalance(Number((data as { crest: number } | null)?.crest ?? 0)))
  }, [profile])

  const amount = Number(text.replace(',', '.'))
  const valid = Number.isFinite(amount) && amount >= 0.01 && Math.abs(amount * 1000 - Math.round(amount * 1000)) < 1e-6
  const fee = valid ? transferFee(amount) : 0
  const enough = balance === null || !valid || balance >= amount

  async function send() {
    if (!valid) return
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('send_crest', { _to: to.id, _amount: Math.round(amount * 1000) / 1000 })
    setBusy(false)
    if (e) return setError(errText(e))
    toast.show(`Отправлено ${fmt(amount)} crest`)
    onClose()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Отправить crest</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Получатель: <b>{to.display_name}</b>
        </p>
        <div className="amount-field">
          <CrestIcon size={28} />
          <input className="field" inputMode="decimal" autoFocus placeholder="0.000" value={text} onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))} />
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Ваш баланс: {balance === null ? '…' : <Crest n={balance} />}
        </p>
        {valid && (
          <dl className="gift-facts">
            <dt>Спишется</dt>
            <dd>
              <Crest n={amount} />
            </dd>
            <dt>Комиссия 3%</dt>
            <dd>
              <Crest n={fee} />
            </dd>
            <dt>Получит {to.display_name}</dt>
            <dd>
              <b>
                <Crest n={Math.round((amount - fee) * 1000) / 1000} />
              </b>
            </dd>
          </dl>
        )}
        {!valid && text !== '' && <p className="msg-error">Минимум 0,01 crest, до трёх знаков после запятой</p>}
        {!enough && <p className="msg-error">Недостаточно crest на балансе</p>}
        {error && <p className="msg-error">{error}</p>}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" disabled={!valid || !enough || busy} aria-busy={busy} onClick={() => void send()}>
            Отправить
          </button>
        </div>
      </div>
    </Overlay>
  )
}
