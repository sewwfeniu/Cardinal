import { useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { UsernameField } from '../components/UsernameField'
import { errText, USERNAME_HELP } from '../lib/api'
import { supabase } from '../lib/supabase'

type Step = 1 | 2 | 3

/** Создание аккаунта по шагам: имя → @юзернейм → условия */
export function Onboarding() {
  const { profile, refreshProfile, signOut } = useAuth()
  const [step, setStep] = useState<Step>(1)
  const [name, setName] = useState(profile?.display_name && profile.display_name !== 'Новый пользователь' ? profile.display_name : '')
  const [username, setUsername] = useState('')
  const [usernameOk, setUsernameOk] = useState(false)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function next() {
    setError('')
    if (step === 1) {
      if (!name.trim()) return setError('Введите имя')
      setStep(2)
      return
    }
    if (step === 2) {
      setBusy(true)
      const { error: e } = await supabase.rpc('set_username', { _u: username })
      setBusy(false)
      if (e) {
        const code = Object.keys(USERNAME_HELP).find((k) => e.message.includes(k))
        return setError(code ? USERNAME_HELP[code] : errText(e))
      }
      setStep(3)
      return
    }
    if (!agree) return setError('Нужно принять условия, чтобы продолжить')
    setBusy(true)
    const { error: e } = await supabase.rpc('complete_onboarding', { _display_name: name.trim() })
    if (e) {
      setBusy(false)
      return setError(errText(e))
    }
    await refreshProfile()
    setBusy(false)
  }

  return (
    <div className="auth-wrap">
      <div className="glass auth-card">
        <div className="steps" aria-label={`Шаг ${step} из 3`}>
          {[1, 2, 3].map((n) => (
            <span key={n} className={`step-dot${n === step ? ' on' : n < step ? ' done' : ''}`} />
          ))}
        </div>

        {step === 1 && (
          <>
            <h1 className="auth-title">Как вас зовут?</h1>
            <p className="auth-sub">Это имя увидят собеседники. Его можно изменить позже</p>
            <input
              className="field"
              placeholder="Имя"
              value={name}
              maxLength={64}
              autoFocus
              autoComplete="name"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void next()}
            />
          </>
        )}

        {step === 2 && (
          <>
            <h1 className="auth-title">Выберите @юзернейм</h1>
            <p className="auth-sub">
              Он уникален: по нему вас находят в поиске. Короткие и редкие юзернеймы — коллекционные, со временем они
              становятся ценными
            </p>
            <UsernameField value={username} onChange={setUsername} onValidity={setUsernameOk} autoFocus />
          </>
        )}

        {step === 3 && (
          <>
            <h1 className="auth-title">Почти готово</h1>
            <p className="auth-sub">
              Ваш юзернейм: <b>@{username}</b>
            </p>
            <label className="check">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>
                Я принимаю{' '}
                <a href="/terms" target="_blank" rel="noreferrer">
                  условия использования
                </a>{' '}
                Cardinal
              </span>
            </label>
          </>
        )}

        {error && <p className="msg-error">{error}</p>}

        <button
          className="btn btn-primary"
          disabled={busy || (step === 2 && !usernameOk) || (step === 3 && !agree)}
          onClick={() => void next()}
        >
          {busy ? 'Подождите…' : step === 3 ? 'Начать' : 'Далее'}
        </button>
        {step > 1 && (
          <button className="btn btn-ghost" disabled={busy} aria-busy={busy} onClick={() => setStep((step - 1) as Step)}>
            Назад
          </button>
        )}
        {step === 1 && (
          <button className="btn btn-ghost" onClick={() => void signOut()}>
            Выйти
          </button>
        )}
      </div>
    </div>
  )
}
