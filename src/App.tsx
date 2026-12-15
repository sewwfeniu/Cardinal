import { useAuth } from './auth/AuthContext'
import { configured } from './lib/supabase'
import { useStatus } from './lib/status'
import { AuthPage } from './pages/AuthPage'
import { BanScreen } from './pages/BanScreen'
import { Onboarding } from './pages/Onboarding'
import { Shell } from './pages/Shell'

export function App() {
  const { session, profile, loading } = useAuth()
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
  if (!profile || !status.loaded) return <div className="center-screen">Загрузка…</div>

  // блокировка важнее всего: заблокированный видит только экран бана
  if (status.ban) return <BanScreen ban={status.ban} />
  if (!profile.onboarded) return <Onboarding />
  return <Shell />
}
