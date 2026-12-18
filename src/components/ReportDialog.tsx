import { useState } from 'react'
import { errText, REPORT_REASONS } from '../lib/api'
import { supabase } from '../lib/supabase'
import { Overlay } from './Overlay'

interface Props {
  type: 'user' | 'message' | 'post' | 'comment' | 'track'
  targetId: string
  title: string
  onClose: () => void
}

/** Жалоба: уходит на сервер и попадает в панель модерации */
export function ReportDialog({ type, targetId, title, onClose }: Props) {
  const [reason, setReason] = useState('spam')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  async function submit() {
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('create_report', {
      _type: type,
      _target: targetId,
      _reason: reason,
      _details: details.trim(),
    })
    setBusy(false)
    if (e) setError(errText(e, 'Не удалось отправить жалобу'))
    else setSent(true)
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {sent ? (
          <>
            <p className="msg-ok">Жалоба отправлена. Модераторы рассмотрят её, а бот Cardinal сообщит результат.</p>
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={onClose}>
                Готово
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="radio-list">
              {REPORT_REASONS.map(([value, label]) => (
                <label key={value} className="check">
                  <input type="radio" name="reason" checked={reason === value} onChange={() => setReason(value)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <textarea
              className="field"
              rows={3}
              maxLength={1000}
              placeholder="Подробности (необязательно)"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
            {error && <p className="msg-error">{error}</p>}
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>
                Отмена
              </button>
              <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void submit()}>
                Отправить
              </button>
            </div>
          </>
        )}
      </div>
    </Overlay>
  )
}
