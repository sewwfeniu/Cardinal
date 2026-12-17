import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../auth/AuthContext'
import { supabase } from './supabase'

export interface Sanction {
  id: number
  kind: 'ban' | 'mute' | 'freeze'
  reason: string
  expires_at: string | null
}

interface RawStatus {
  server_time: string
  roles: string[]
  permissions: string[]
  sanctions: Sanction[]
}

interface StatusState {
  loaded: boolean
  /** причина, если состояние аккаунта не удалось загрузить */
  error: string | null
  roles: string[]
  permissions: string[]
  ban: Sanction | null
  mute: Sanction | null
  freeze: Sanction | null
  isStaff: boolean
  can: (permission: string) => boolean
  /** текущее время СЕРВЕРА в мс. Часы телефона не участвуют */
  serverNow: () => number
  refresh: () => Promise<void>
}

const StatusContext = createContext<StatusState | null>(null)

export function StatusProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const userId = session?.user.id ?? null
  const [raw, setRaw] = useState<RawStatus | null>(null)
  const [tick, setTick] = useState(0)
  const [error, setError] = useState<string | null>(null)
  // точка отсчёта: время сервера в момент ответа + монотонные часы браузера (performance.now).
  // Перевод часов в телефоне эту схему не ломает.
  const anchor = useRef({ server: Date.now(), perf: performance.now() })

  const serverNow = useCallback(() => anchor.current.server + (performance.now() - anchor.current.perf), [])

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_status')
    if (error || !data) {
      setError(error ? (error.code ? `${error.code}: ${error.message}` : error.message) : 'Пустой ответ сервера')
      return
    }
    setError(null)
    const next = data as RawStatus
    anchor.current = { server: Date.parse(next.server_time), perf: performance.now() }
    setRaw(next)
  }, [])

  useEffect(() => {
    if (!userId) {
      setRaw(null)
      return
    }
    void refresh()
    const channel = supabase
      .channel(`sanctions:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sanctions', filter: `user_id=eq.${userId}` }, () => {
        void refresh()
      })
      .subscribe()
    const interval = setInterval(() => void refresh(), 30_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
      void supabase.removeChannel(channel)
    }
  }, [userId, refresh])

  // когда срок ближайшей санкции истекает по времени сервера — перечитываем состояние
  useEffect(() => {
    if (!raw) return
    const now = serverNow()
    const upcoming = raw.sanctions
      .map((s) => (s.expires_at ? Date.parse(s.expires_at) - now : Infinity))
      .filter((ms) => ms > 0 && ms < 2 ** 31 - 1)
    if (upcoming.length === 0) return
    const t = setTimeout(() => {
      setTick((n) => n + 1)
      void refresh()
    }, Math.min(...upcoming) + 500)
    return () => clearTimeout(t)
  }, [raw, serverNow, refresh])

  const value = useMemo<StatusState>(() => {
    const now = serverNow()
    const active = (raw?.sanctions ?? []).filter((s) => !s.expires_at || Date.parse(s.expires_at) > now)
    const pick = (kind: Sanction['kind']) => active.find((s) => s.kind === kind) ?? null
    const permissions = raw?.permissions ?? []
    const roles = raw?.roles ?? []
    return {
      loaded: raw !== null,
      error,
      roles,
      permissions,
      ban: pick('ban'),
      mute: pick('mute'),
      freeze: pick('freeze'),
      isStaff: roles.length > 0,
      can: (p: string) => permissions.includes(p),
      serverNow,
      refresh,
    }
    // tick нужен, чтобы пересчитать «активные» после истечения срока
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, serverNow, refresh, tick, error])

  return <StatusContext.Provider value={value}>{children}</StatusContext.Provider>
}

export function useStatus(): StatusState {
  const ctx = useContext(StatusContext)
  if (!ctx) throw new Error('useStatus must be used inside StatusProvider')
  return ctx
}
