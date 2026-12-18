import { useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { Overlay } from './Overlay'

/** Подтверждение входа на другом устройстве. Показывает код, который виден и на экране нового устройства. */
export function ApproveLoginDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast()
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void supabase.rpc('qr_login_info', { _id: id }).then(({ data, error: e }) => {
      if (e) return setError(e.message.includes('qr_expired') ? 'Код входа устарел. Обновите QR на экране нового устройства.' : errText(e))
      const row = (Array.isArray(data) ? data[0] : data) as { code: string } | undefined
      setCode(row?.code ?? null)
    })
  }, [id])

  async function approve() {
    setBusy(true)
    setError('')
    const { error: e } = await supabase.functions.invoke('qr-approve', { body: { id } })
    setBusy(false)
    if (e) return setError('Не удалось подтвердить вход. Возможно, код устарел или функция qr-approve не развёрнута.')
    toast.show('Вход подтверждён')
    onClose()
  }
  async function deny() {
    await supabase.rpc('qr_login_deny', { _id: id })
    onClose()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <h2>Войти на другом устройстве?</h2>
        {code ? (
          <>
            <p className="muted" style={{ margin: 0 }}>Код на экране нового устройства должен совпасть:</p>
            <div className="login-code">{code}</div>
            <p className="msg-error" style={{ margin: 0 }}>
              Подтверждайте, только если вы сами открыли Cardinal на этом устройстве. Иначе кто-то получит доступ к вашему аккаунту.
            </p>
          </>
        ) : (
          !error && <div className="skeleton" style={{ height: 80 }} />
        )}
        {error && <p className="msg-error">{error}</p>}
        <div className="row-between" style={{ gap: 10 }}>
          <button className="btn" onClick={() => void deny()}>
            Это не я
          </button>
          <button className="btn btn-primary" disabled={!code || busy} aria-busy={busy} onClick={() => void approve()}>
            Подтвердить вход
          </button>
        </div>
      </div>
    </Overlay>
  )
}
