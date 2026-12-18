// Значки пользователей: цвет галочки и подарок-статус.
// Запросы собираются в пачки и кэшируются, чтобы список из 50 чатов не делал 50 запросов.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

export interface Badge {
  user_id: string
  verified: boolean
  style: 'blue' | 'black' | 'gold'
  major: boolean
  frame: string | null
  theme: string | null
  st_model: string | null
  st_name: string | null
  st_serial: number | null
  st_variant: string | null
  st_backdrop: string | null
  st_pattern: string | null
  st_rarity: string | null
}

const TTL = 5 * 60 * 1000
const cache = new Map<string, { at: number; badge: Badge | null }>()
const waiting = new Map<string, Array<(b: Badge | null) => void>>()
let timer: ReturnType<typeof setTimeout> | null = null

async function flush(): Promise<void> {
  timer = null
  const ids = [...waiting.keys()].slice(0, 200)
  const callbacks = new Map(ids.map((id) => [id, waiting.get(id) ?? []]))
  ids.forEach((id) => waiting.delete(id))
  if (waiting.size > 0) timer = setTimeout(() => void flush(), 30)
  const { data, error } = await supabase.rpc('user_badges', { _uids: ids })
  const rows = new Map(((data ?? []) as Badge[]).map((b) => [b.user_id, b]))
  for (const id of ids) {
    const badge = error ? null : (rows.get(id) ?? null)
    if (!error) cache.set(id, { at: Date.now(), badge })
    callbacks.get(id)?.forEach((cb) => cb(badge))
  }
}

export function fetchBadge(id: string): Promise<Badge | null> {
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.badge)
  return new Promise((resolve) => {
    const list = waiting.get(id) ?? []
    list.push(resolve)
    waiting.set(id, list)
    if (!timer) timer = setTimeout(() => void flush(), 30)
  })
}

/** Сбросить кэш (после смены подарка-статуса) */
export function invalidateBadge(id?: string): void {
  if (id) cache.delete(id)
  else cache.clear()
}

export function useBadge(userId: string | undefined): Badge | null {
  const [badge, setBadge] = useState<Badge | null>(() => (userId ? (cache.get(userId)?.badge ?? null) : null))
  useEffect(() => {
    if (!userId) return
    let alive = true
    void fetchBadge(userId).then((b) => alive && setBadge(b))
    return () => {
      alive = false
    }
  }, [userId])
  return badge
}
