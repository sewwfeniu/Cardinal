import { useAuth } from './auth/AuthContext'
import { configured } from './lib/supabase'
import { AuthPage } from './pages/AuthPage'
import { MessengerPage } from './pages/MessengerPage'

export function App() {
  const { session, loading } = useAuth()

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
  return session ? <MessengerPage /> : <AuthPage />
}
