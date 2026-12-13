import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

/** false, если .env не заполнен (приложение покажет подсказку вместо падения) */
export const configured = Boolean(url && anonKey && !url.includes('YOUR-PROJECT'))

export const supabase = createClient(
  configured ? url : 'http://localhost:54321',
  configured ? anonKey : 'not-configured',
  {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    realtime: { params: { eventsPerSecond: 20 } },
  },
)
