import { useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { supabase } from '../lib/supabase'
import { Overlay } from './Overlay'

interface Ticket {
  id: number
  subject: string
  body: string
  status: 'open' | 'closed'
  reply: string | null
  created_at: string
}

/** Обращение в поддержку. Работает и для заблокированных: это их способ обжаловать */
export function SupportDialog({ onClose, defaultSubject = '' }: { onClose: () => void; defaultSubject?: string }) {
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [subject, setSubject] = useState(defaultSubject)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  async function load() {
    const { data } = await supabase.from('support_tickets').select('*').order('id', { ascending: false }).limit(20)
    setTickets((data ?? []) as Ticket[])
  }

  useEffect(() => {
    void load()
  }, [])

  async function send() {
    if (subject.trim().length < 3 || body.trim().length < 3) return setError('Заполните тему и описание (минимум 3 символа)')
    setBusy(true)
    setError('')
    setInfo('')
    const { error: e } = await supabase.rpc('create_support_ticket', { _subject: subject, _body: body })
    setBusy(false)
    if (e) return setError(errText(e))
    setSubject('')
    setBody('')
    setInfo('Обращение отправлено. Ответ придёт от бота Cardinal и появится здесь.')
    await load()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <h2>Поддержка</h2>
        <input className="field" placeholder="Тема" maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} />
        <textarea className="field" rows={4} maxLength={2000} placeholder="Опишите, что случилось" value={body} onChange={(e) => setBody(e.target.value)} />
        {error && <p className="msg-error">{error}</p>}
        {info && <p className="msg-ok">{info}</p>}
        <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void send()}>
          {busy ? 'Отправляем…' : 'Отправить'}
        </button>

        {tickets.length > 0 && <h3 className="section-title">Ваши обращения</h3>}
        {tickets.map((t) => (
          <div key={t.id} className="ticket glass">
            <div className="ticket-head">
              <b>{t.subject}</b>
              <span className="muted">{formatDateTime(t.created_at)}</span>
            </div>
            <div className="muted">{t.status === 'open' ? 'На рассмотрении' : 'Закрыто'}</div>
            {t.reply && <div className="ticket-reply">Ответ: {t.reply}</div>}
          </div>
        ))}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </Overlay>
  )
}
