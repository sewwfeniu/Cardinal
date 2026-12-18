import { useEffect, useState } from 'react'
import { checkSchema, type SchemaState } from './lib/schema'
import { useAuth } from './auth/AuthContext'
import { configured } from './lib/supabase'
import { useStatus } from './lib/status'
import { AuthPage } from './pages/AuthPage'
import { BanScreen } from './pages/BanScreen'
import { Onboarding } from './pages/Onboarding'
import { Shell } from './pages/Shell'

export function App() {
  const { session, profile, loading, profileError, retryProfile, signOut } = useAuth()
  const status = useStatus()

  if (!configured) {
    return (
      <div className="auth-wrap">
        <div className="glass config-warn">
          <h2 style={{ marginTop: 0 }}>Cardinal не настроен</h2>
          <p>
            Скопируйте <code>.env.example</code> в <code>.env</code> и вставьте <code>VITE_SUPABASE_URL</code> и{' '}
            <code>VITE_SUPABASE_ANON_KEY</code> из Supabase (Settings → API). Затем перезапустите <code>npm run dev</code>.
          </p>
        </div>
      </div>
    )
  }

  if (loading) return <div className="center-screen">Загрузка…</div>
  if (!session) return <AuthPage />
  if (!profile && profileError) return <ProfileProblem error={profileError} onRetry={retryProfile} onSignOut={() => void signOut()} />
  if (profile && !status.loaded && status.error) return <ProfileProblem error={status.error} onRetry={() => void status.refresh()} onSignOut={() => void signOut()} />
  if (!profile || !status.loaded) return <div className="center-screen">Загрузка…</div>

  // блокировка важнее всего: заблокированный видит только экран бана
  if (status.ban) return <BanScreen ban={status.ban} />
  if (!profile.onboarded) return <Onboarding />
  return <Shell />
}

function hint(error: string): string {
  const e = error.toLowerCase()
  if (e.includes('failed to fetch') || e.includes('network')) return 'Нет соединения с сервером. Проверьте интернет и повторите.'
  if (e.includes('42p01') || e.includes('pgrst205') || e.includes('does not exist') || e.includes('schema cache')) {
    return 'База данных не настроена: в Supabase нужно выполнить все миграции по порядку.'
  }
  if (e.includes('42883') || e.includes('pgrst202')) return 'В базе нет нужной функции: выполните последние миграции.'
  return 'Не удалось загрузить профиль.'
}

function ProfileProblem({ error, onRetry, onSignOut }: { error: string; onRetry: () => void; onSignOut: () => void }) {
  const [schema, setSchema] = useState<SchemaState | null>(null)
  useEffect(() => {
    let alive = true
    void checkSchema().then((s) => alive && setSchema(s))
    return () => {
      alive = false
    }
  }, [error])
  return (
    <div className="auth-wrap">
      <div className="glass config-warn" role="alert">
        <h2 style={{ marginTop: 0 }}>Профиль не загрузился</h2>
        <p>{schema && !schema.ok ? schema.note : hint(error)}</p>
        {schema?.ok && <p className="muted small">База в порядке (версия схемы {schema.version}), ошибка во внешнем слое: попробуйте повторить.</p>}
        <p className="muted small" style={{ wordBreak: 'break-word' }}>{error}</p>
        <div className="modal-actions">
          <button className="btn" onClick={onSignOut}>
            Выйти
          </button>
          <button className="btn btn-primary" onClick={onRetry}>
            Повторить
          </button>
        </div>
      </div>
    </div>
  )
}
