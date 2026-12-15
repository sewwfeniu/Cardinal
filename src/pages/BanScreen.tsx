import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { SupportDialog } from '../components/SupportDialog'
import { formatDateTime, formatRemaining } from '../lib/format'
import { useStatus, type Sanction } from '../lib/status'

/** Экран блокировки: размытый фон, причина, срок и две кнопки внизу */
export function BanScreen({ ban }: { ban: Sanction }) {
  const { signOut } = useAuth()
  const { serverNow, refresh } = useStatus()
  const [, setTick] = useState(0)
  const [support, setSupport] = useState(false)

  // обратный отсчёт по времени сервера; когда срок вышел — перечитываем состояние
  useEffect(() => {
    const t = setInterval(() => {
      setTick((n) => n + 1)
      if (ban.expires_at && Date.parse(ban.expires_at) <= serverNow()) void refresh()
    }, 1000)
    return () => clearInterval(t)
  }, [ban.expires_at, serverNow, refresh])

  const remaining = ban.expires_at ? Date.parse(ban.expires_at) - serverNow() : null

  return (
    <div className="ban-screen">
      {/* декоративный размытый «интерфейс» на заднем плане */}
      <div className="ban-backdrop" aria-hidden="true">
        {Array.from({ length: 9 }).map((_, i) => (
          <div key={i} className="ban-row">
            <span className="ban-av" />
            <span className="ban-lines">
              <i style={{ width: `${40 + ((i * 17) % 40)}%` }} />
              <i style={{ width: `${55 + ((i * 11) % 35)}%` }} />
            </span>
          </div>
        ))}
      </div>
      <div className="ban-blur" />

      <div className="ban-content">
        <div className="ban-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M5.6 5.6l12.8 12.8" />
          </svg>
        </div>
        <h1>Аккаунт заблокирован</h1>
        <p className="ban-reason">Причина: {ban.reason}</p>
        <p className="ban-term">
          {ban.expires_at
            ? `Блокировка до ${formatDateTime(ban.expires_at)}${remaining !== null ? ` · осталось ${formatRemaining(remaining)}` : ''}`
            : 'Блокировка бессрочная'}
        </p>
        <p className="muted">Если вы считаете, что это ошибка, напишите в поддержку.</p>
      </div>

      <div className="ban-actions">
        <button className="btn btn-primary" onClick={() => setSupport(true)}>
          Поддержка
        </button>
        <button className="btn" onClick={() => void signOut()}>
          Выйти
        </button>
      </div>

      {support && <SupportDialog defaultSubject="Обжалование блокировки" onClose={() => setSupport(false)} />}
    </div>
  )
}
