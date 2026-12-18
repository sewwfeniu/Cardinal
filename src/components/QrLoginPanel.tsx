import QRCode from 'qrcode'
import { useCallback, useEffect, useRef, useState } from 'react'
import { loginPayload } from '../lib/qr'
import { supabase } from '../lib/supabase'

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Вход по QR на сайте: показывает код, ждёт подтверждения с телефона, затем входит одноразовым токеном */
export function QrLoginPanel({ onBack }: { onBack: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [round, setRound] = useState(0)

  const start = useCallback(() => setRound((n) => n + 1), [])

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    setError('')
    setCode('')
    void (async () => {
      const secret = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('')
      const { data, error: e } = await supabase.rpc('qr_login_create', { _secret_hash: await sha256Hex(secret) })
      if (!alive) return
      const row = (Array.isArray(data) ? data[0] : data) as { id: string; code: string } | undefined
      if (e || !row) return setError('Не удалось создать код. Проверьте интернет и что выполнена миграция 0017.')
      setCode(row.code)
      if (canvas.current) await QRCode.toCanvas(canvas.current, loginPayload(row.id), { width: 220, margin: 1, errorCorrectionLevel: 'M' })

      const poll = async () => {
        if (!alive) return
        const r = await supabase.rpc('qr_login_poll', { _id: row.id, _secret: secret })
        if (!alive) return
        if (r.error) return setError('Код устарел.')
        const p = (Array.isArray(r.data) ? r.data[0] : r.data) as { status: string; token_hash: string | null } | undefined
        if (p?.status === 'approved' && p.token_hash) {
          const v = await supabase.auth.verifyOtp({ token_hash: p.token_hash, type: 'magiclink' })
          if (v.error && alive) setError('Не удалось войти. Попробуйте ещё раз.')
          return
        }
        if (!p || p.status === 'expired') return start() // обновляем код сам
        if (p.status === 'denied') return setError('Вход отклонён на телефоне.')
        timer = setTimeout(() => void poll(), 2000)
      }
      timer = setTimeout(() => void poll(), 2000)
    })()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [round, start])

  return (
    <div className="qr-login">
      <canvas ref={canvas} className="qr-login-canvas" aria-label="QR-код для входа" />
      {code && (
        <p className="muted center" style={{ margin: 0 }}>
          Код для сверки: <b className="login-code-inline">{code}</b>
        </p>
      )}
      <ol className="muted small qr-steps">
        <li>Откройте Cardinal на телефоне, где вы уже вошли</li>
        <li>Профиль → значок QR → «Сканер»</li>
        <li>Наведите камеру сюда и подтвердите вход</li>
      </ol>
      {error && (
        <p className="msg-error">
          {error} <button type="button" className="link-btn" onClick={start}>Показать новый код</button>
        </p>
      )}
      <button type="button" className="link-btn" onClick={onBack}>
        Войти по почте и паролю
      </button>
    </div>
  )
}
