// Трек, прикреплённый к посту. Запросы по постам собираются в пачку.
import { useEffect, useState } from 'react'
import type { Track } from './music'
import { supabase } from './supabase'

const cache = new Map<number, Track | null>()
const waiting = new Map<number, Array<(t: Track | null) => void>>()
let timer: ReturnType<typeof setTimeout> | null = null

async function flush(): Promise<void> {
  timer = null
  const ids = [...waiting.keys()].slice(0, 100)
  const cbs = new Map(ids.map((id) => [id, waiting.get(id) ?? []]))
  ids.forEach((id) => waiting.delete(id))
  if (waiting.size > 0) timer = setTimeout(() => void flush(), 30)
  const { data, error } = await supabase.rpc('post_tracks_for', { _ids: ids })
  const rows = new Map<number, Track>()
  if (!error) for (const r of (data ?? []) as Array<{ post_id: number; track: Track }>) rows.set(Number(r.post_id), { ...r.track, plays: Number(r.track.plays) })
  for (const id of ids) {
    const t = error ? null : (rows.get(id) ?? null)
    if (!error) cache.set(id, t)
    cbs.get(id)?.forEach((cb) => cb(t))
  }
}

export function forgetPostTrack(postId: number): void {
  cache.delete(postId)
}

export function usePostTrack(postId: number): Track | null {
  const [t, setT] = useState<Track | null>(() => cache.get(postId) ?? null)
  useEffect(() => {
    let alive = true
    if (cache.has(postId)) {
      setT(cache.get(postId) ?? null)
      return
    }
    const list = waiting.get(postId) ?? []
    list.push((x) => alive && setT(x))
    waiting.set(postId, list)
    if (!timer) timer = setTimeout(() => void flush(), 30)
    return () => {
      alive = false
    }
  }, [postId])
  return t
}
