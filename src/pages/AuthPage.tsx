import { QrLoginPanel } from '../components/QrLoginPanel'
import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthContext'

const RESEND_SECONDS = 60

export function AuthPage() {
  const { signIn, signUp, verifyEmailCode, resendEmailCode } = useAuth()
  const [mode, setMode] = useState<'login' | 'register' | 'confirm' | 'qr'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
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

  function switchMode(next: 'login' | 'register' | 'qr') {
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
    if (mode === 'register' && password !== password2) return setError('Пароли не совпадают')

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
        const res = await signUp(email, password)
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

  if (mode === 'qr') {
    return (
      <div className="auth-wrap">
        <div className="glass auth-card">
          <div className="auth-logo">C</div>
          <h1 className="auth-title">Вход по QR</h1>
          <QrLoginPanel onBack={() => switchMode('login')} />
        </div>
      </div>
    )
  }

  return (
    <div className="auth-wrap">
      <form className="glass auth-card" onSubmit={onSubmit} noValidate>
        <div className="auth-logo">C</div>
        <h1 className="auth-title">Cardinal</h1>
        <p className="auth-sub">
          {mode === 'register' ? 'Сначала почта и пароль. Имя и @юзернейм выберете на следующих шагах' : 'Быстрый и безопасный мессенджер'}
        </p>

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

        {mode === 'confirm' ? (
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
            {mode === 'register' && (
              <>
                <input
                  className="field"
                  type="password"
                  placeholder="Повторите пароль"
                  value={password2}
                  autoComplete="new-password"
                  onChange={(e) => setPassword2(e.target.value)}
                />
                <PasswordStrength password={password} />
                {password2.length > 0 && password !== password2 && <p className="msg-error">Пароли не совпадают</p>}
              </>
            )}
          </>
        )}

        {error && <p className="msg-error">{error}</p>}
        {info && <p className="msg-ok">{info}</p>}

        <button className="btn btn-primary" type="submit" disabled={busy} aria-busy={busy}>
          {busy ? 'Подождите…' : mode === 'login' ? 'Войти' : mode === 'register' ? 'Продолжить' : 'Подтвердить'}
        </button>

        {mode === 'login' && (
          <button className="btn btn-ghost" type="button" onClick={() => switchMode('qr')}>
            Войти по QR-коду
          </button>
        )}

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

/** Индикатор надёжности пароля: длина и разнообразие символов (подсказка, не замена проверке на сервере) */
function PasswordStrength({ password }: { password: string }) {
  if (!password) return null
  let score = 0
  if (password.length >= 8) score++
  if (password.length >= 12) score++
  if (/[a-zа-я]/.test(password) && /[A-ZА-Я]/.test(password)) score++
  if (/\d/.test(password)) score++
  if (/[^\p{L}\d]/u.test(password)) score++
  const level = password.length < 8 ? 0 : Math.min(3, Math.max(1, score - 1))
  const labels = ['Слишком короткий', 'Слабый', 'Средний', 'Надёжный']
  return (
    <div className={`pw-strength lvl${level}`} aria-live="polite">
      <div className="pw-bars">
        {[1, 2, 3].map((i) => (
          <span key={i} className={level >= i ? 'on' : ''} />
        ))}
      </div>
      <span>{labels[level]}</span>
    </div>
  )
}
