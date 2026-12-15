import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Presence } from './types'

/** Статус собеседника «в сети / был(а)». Время считает сервер, скрытое — не раскрывается */
export function usePresence(userId: string | null): Presence | null {
  const [presence, setPresence] = useState<Presence | null>(null)

  useEffect(() => {
    setPresence(null)
    if (!userId) return
    let cancelled = false
    const load = () => {
      void supabase.rpc('get_presence', { _uid: userId }).then(({ data }) => {
        if (cancelled) return
        const row = (Array.isArray(data) ? data[0] : data) as Presence | undefined
        if (row) setPresence(row)
      })
    }
    load()
    const t = setInterval(load, 30_000)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [userId])

  return presence
}
