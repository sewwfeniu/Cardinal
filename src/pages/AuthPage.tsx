import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthContext'

const USERNAME_RE = /^[a-z][a-z0-9_]{4,31}$/
const RESEND_SECONDS = 60

export function AuthPage() {
  const { signIn, signUp, verifyEmailCode, resendEmailCode } = useAuth()
  const [mode, setMode] = useState<'login' | 'register' | 'confirm'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  function switchMode(next: 'login' | 'register') {
    setMode(next)
    setError('')
    setInfo('')
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError('')
    setInfo('')

    if (mode === 'confirm') {
      if (!/^\d{6,10}$/.test(code.trim())) return setError('Введите код из письма (только цифры)')
      setBusy(true)
      try {
        const err = await verifyEmailCode(email, code)
        if (err) setError(err)
      } finally {
        setBusy(false)
      }
      return
    }

    if (!email.includes('@')) return setError('Введите корректный email')
    if (password.length < 8) return setError('Пароль — минимум 8 символов')

    setBusy(true)
    try {
      if (mode === 'login') {
        const err = await signIn(email, password)
        if (err) {
          setError(err)
          if (err.includes('Подтвердите email')) {
            setMode('confirm')
            setInfo('Введите код из письма. Если письма нет, отправьте код ещё раз.')
          }
        }
      } else {
        const uname = username.trim().toLowerCase()
        if (!USERNAME_RE.test(uname)) {
          setError('Юзернейм: 5–32 символа, латиница, цифры и «_», начинается с буквы')
          return
        }
        const res = await signUp({ email, password, username: uname, displayName })
        if (res.error) setError(res.error)
        else if (res.needsConfirm) {
          setMode('confirm')
          setCooldown(RESEND_SECONDS)
          setInfo(`Мы отправили код на ${email.trim()}. Введите его ниже.`)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    if (cooldown > 0 || busy) return
    setError('')
    setBusy(true)
    const err = await resendEmailCode(email)
    setBusy(false)
    if (err) setError(err)
    else {
      setInfo('Код отправлен повторно.')
      setCooldown(RESEND_SECONDS)
    }
  }

  return (
    <div className="auth-wrap">
      <form className="glass auth-card" onSubmit={onSubmit} noValidate>
        <div className="auth-logo">C</div>
        <h1 className="auth-title">Cardinal</h1>
        <p className="auth-sub">Быстрый и безопасный мессенджер</p>

        {mode !== 'confirm' && (
          <div className="seg glass">
            <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => switchMode('login')}>
              Вход
            </button>
            <button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => switchMode('register')}>
              Регистрация
            </button>
          </div>
        )}

        {mode === 'register' && (
          <>
            <input
              className="field"
              placeholder="Имя"
              value={displayName}
              maxLength={64}
              autoComplete="name"
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <input
              className="field"
              placeholder="Юзернейм (например, ivan_2026)"
              value={username}
              maxLength={32}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="username"
              onChange={(e) => setUsername(e.target.value)}
            />
            <p className="hint">По юзернейму вас смогут найти. Позже изменить нельзя.</p>
          </>
        )}

        {mode === 'confirm' ? (
          <>
            <input
              className="field"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="Код из письма"
              value={code}
              maxLength={10}
              autoFocus
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              style={{ textAlign: 'center', letterSpacing: '0.3em', fontSize: 20 }}
            />
          </>
        ) : (
          <>
            <input
              className="field"
              type="email"
              placeholder="Email"
              value={email}
              autoComplete="email"
              onChange={(e) => setEmail(e.target.value)}
            />
            <input
              className="field"
              type="password"
              placeholder="Пароль (минимум 8 символов)"
              value={password}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              onChange={(e) => setPassword(e.target.value)}
            />
          </>
        )}

        {error && <p className="msg-error">{error}</p>}
        {info && <p className="msg-ok">{info}</p>}

        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? 'Подождите…' : mode === 'login' ? 'Войти' : mode === 'register' ? 'Создать аккаунт' : 'Подтвердить'}
        </button>

        {mode === 'confirm' && (
          <>
            <button className="btn" type="button" onClick={() => void resend()} disabled={cooldown > 0 || busy}>
              {cooldown > 0 ? `Отправить код ещё раз (${cooldown} с)` : 'Отправить код ещё раз'}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => switchMode('login')}>
              Назад
            </button>
          </>
        )}
      </form>
    </div>
  )
}
