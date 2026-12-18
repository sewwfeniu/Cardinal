// Th music: плеер, лайки, загрузка треков. Один <audio> на всё приложение, работает и при переходах между разделами.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errText } from './api'
import { supabase } from './supabase'

export interface Track {
  id: string
  title: string
  artist: string
  description: string | null
  cover_path: string | null
  /** мой трек (только у автора) */
  mine: boolean
  status: 'private' | 'pending' | 'approved' | 'rejected'
  reject_reason: string | null
  path: string
  duration: number
  lyrics: string | null
  plays: number
  likes: number
  liked: boolean
  created_at: string
}

export const MUSIC_BUCKET = 'music'
export const MAX_TRACK_BYTES = 15 * 1024 * 1024
const ALLOWED = ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav']

export function trackUrl(path: string): string {
  return supabase.storage.from(MUSIC_BUCKET).getPublicUrl(path).data.publicUrl
}

export const trackCoverUrl = (t: { cover_path: string | null }): string | null => (t.cover_path ? trackUrl(t.cover_path) : null)

export const STATUS_LABEL: Record<Track['status'], string> = {
  private: 'Личный',
  pending: 'На проверке',
  approved: 'В каталоге',
  rejected: 'Отклонён',
}

/** Обложка: квадрат 600×600 JPEG на устройстве */
async function squareCover(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const s = Math.min(bmp.width, bmp.height)
  const c = document.createElement('canvas')
  c.width = c.height = 600
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 600, 600)
  bmp.close()
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.88))
  if (!blob) throw new Error('encode')
  return blob
}

export async function uploadCover(uid: string, file: File): Promise<string> {
  let blob: Blob
  try {
    blob = await squareCover(file)
  } catch {
    throw new Error('Не удалось прочитать картинку')
  }
  const path = `${uid}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(MUSIC_BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw new Error(errText(error, 'Не удалось загрузить обложку'))
  return path
}

export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const s = Math.floor(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Прочитать длительность файла до загрузки */
function audioDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const a = new Audio()
    const done = (fn: () => void) => {
      URL.revokeObjectURL(url)
      fn()
    }
    const timer = setTimeout(() => done(() => reject(new Error('bad_audio'))), 10000)
    a.preload = 'metadata'
    a.onloadedmetadata = () => {
      clearTimeout(timer)
      done(() => (Number.isFinite(a.duration) && a.duration > 0 ? resolve(Math.ceil(a.duration)) : reject(new Error('bad_audio'))))
    }
    a.onerror = () => {
      clearTimeout(timer)
      done(() => reject(new Error('bad_audio')))
    }
    a.src = url
  })
}

export interface TrackMeta {
  title: string
  artist: string
  description: string
  lyrics: string
}

export async function uploadTrack(uid: string, file: File, meta: TrackMeta, cover: File | null): Promise<void> {
  if (!ALLOWED.includes(file.type)) throw new Error('Поддерживаются MP3, M4A/AAC, OGG, WAV и WebM')
  if (file.size > MAX_TRACK_BYTES) throw new Error('Файл больше 15 МБ')
  let duration: number
  try {
    duration = await audioDuration(file)
  } catch {
    throw new Error('Не удалось прочитать аудиофайл')
  }
  const ext = (file.name.split('.').pop() ?? 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'mp3'
  const path = `${uid}/${crypto.randomUUID()}.${ext}`
  const coverPath = cover ? await uploadCover(uid, cover) : null
  const up = await supabase.storage.from(MUSIC_BUCKET).upload(path, file, { contentType: file.type, upsert: false })
  if (up.error) {
    if (coverPath) await supabase.storage.from(MUSIC_BUCKET).remove([coverPath])
    throw new Error(errText(up.error, 'Не удалось загрузить файл. Проверьте, что выполнены миграции 0014 и 0015.'))
  }
  const { error } = await supabase.rpc('music_add', {
    _title: meta.title.trim(),
    _artist: meta.artist.trim(),
    _path: path,
    _duration: duration,
    _lyrics: meta.lyrics.trim() || null,
    _description: meta.description.trim() || null,
    _cover: coverPath,
  })
  if (error) {
    await supabase.storage.from(MUSIC_BUCKET).remove([path, ...(coverPath ? [coverPath] : [])])
    throw new Error(errText(error))
  }
}

export async function updateTrack(uid: string, t: Track, meta: TrackMeta, newCover: File | null): Promise<void> {
  const coverPath = newCover ? await uploadCover(uid, newCover) : t.cover_path
  const { error } = await supabase.rpc('music_update', {
    _id: t.id,
    _title: meta.title.trim(),
    _artist: meta.artist.trim(),
    _description: meta.description.trim() || null,
    _lyrics: meta.lyrics.trim() || null,
    _cover: coverPath,
  })
  if (error) throw new Error(errText(error))
  if (newCover && t.cover_path) await supabase.storage.from(MUSIC_BUCKET).remove([t.cover_path])
}

export async function deleteTrack(t: Pick<Track, 'id' | 'cover_path'>): Promise<void> {
  const { data, error } = await supabase.rpc('music_delete', { _id: t.id })
  if (error) throw new Error(errText(error))
  // файл удаляет автор; у модератора прав на файл нет, тогда запись исчезла, а файл останется без ссылки
  if (typeof data === 'string') await supabase.storage.from(MUSIC_BUCKET).remove([data, ...(t.cover_path ? [t.cover_path] : [])])
}

interface Player {
  current: Track | null
  playing: boolean
  position: number
  duration: number
  play: (t: Track, queue?: Track[]) => void
  toggle: () => void
  next: () => void
  prev: () => void
  seek: (sec: number) => void
  stop: () => void
  /** трек с учётом локально изменённых лайков */
  view: (t: Track) => Track
  like: (t: Track) => Promise<string | null>
}

const Ctx = createContext<Player | null>(null)
export const usePlayer = (): Player => {
  const c = useContext(Ctx)
  if (!c) throw new Error('MusicProvider отсутствует')
  return c
}

export function MusicProvider({ children }: { children: ReactNode }) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const queueRef = useRef<Track[]>([])
  const [current, setCurrent] = useState<Track | null>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [over, setOver] = useState<Record<string, { liked: boolean; likes: number }>>({})

  const load = useCallback((t: Track) => {
    const a = audio.current
    if (!a) return
    a.src = trackUrl(t.path)
    setCurrent(t)
    setPosition(0)
    setDuration(t.duration)
    void a.play().catch(() => setPlaying(false))
    void supabase.rpc('music_play', { _id: t.id }) // только счётчик прослушиваний
  }, [])

  const step = useCallback(
    (d: 1 | -1) => {
      const q = queueRef.current
      const i = q.findIndex((x) => x.id === current?.id)
      if (i < 0 || q.length === 0) return
      const n = q[(i + d + q.length) % q.length]
      load(n)
    },
    [current, load],
  )
  const stepRef = useRef(step)
  stepRef.current = step

  useEffect(() => {
    const a = new Audio()
    a.preload = 'auto'
    audio.current = a
    a.onplay = () => setPlaying(true)
    a.onpause = () => setPlaying(false)
    a.ontimeupdate = () => setPosition(a.currentTime)
    a.onloadedmetadata = () => Number.isFinite(a.duration) && setDuration(a.duration)
    a.onended = () => stepRef.current(1)
    return () => {
      a.pause()
      a.src = ''
    }
  }, [])

  const view = useCallback((t: Track) => (over[t.id] ? { ...t, ...over[t.id] } : t), [over])

  const like = useCallback(
    async (t: Track): Promise<string | null> => {
      const v = view(t)
      const on = !v.liked
      setOver((o) => ({ ...o, [t.id]: { liked: on, likes: Math.max(0, v.likes + (on ? 1 : -1)) } }))
      const { data, error } = await supabase.rpc('music_like', { _id: t.id, _on: on })
      if (error) {
        setOver((o) => ({ ...o, [t.id]: { liked: v.liked, likes: v.likes } }))
        return errText(error)
      }
      setOver((o) => ({ ...o, [t.id]: { liked: on, likes: Number(data) } }))
      return null
    },
    [view],
  )

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    if (!current) return
    ms.metadata = new MediaMetadata({ title: current.title, artist: current.artist, artwork: current.cover_path ? [{ src: trackUrl(current.cover_path), sizes: '600x600', type: 'image/jpeg' }] : [] })
    ms.setActionHandler('play', () => void audio.current?.play())
    ms.setActionHandler('pause', () => audio.current?.pause())
    ms.setActionHandler('nexttrack', () => stepRef.current(1))
    ms.setActionHandler('previoustrack', () => stepRef.current(-1))
  }, [current])

  const value = useMemo<Player>(
    () => ({
      current,
      playing,
      position,
      duration,
      play: (t, queue) => {
        if (queue) queueRef.current = queue
        else if (!queueRef.current.some((x) => x.id === t.id)) queueRef.current = [t]
        if (current?.id === t.id && audio.current) {
          void audio.current.play().catch(() => undefined)
          return
        }
        load(t)
      },
      toggle: () => {
        const a = audio.current
        if (!a || !current) return
        if (a.paused) void a.play().catch(() => undefined)
        else a.pause()
      },
      next: () => step(1),
      prev: () => {
        const a = audio.current
        if (a && a.currentTime > 4) a.currentTime = 0
        else step(-1)
      },
      seek: (s) => {
        if (audio.current) audio.current.currentTime = s
      },
      stop: () => {
        audio.current?.pause()
        setCurrent(null)
      },
      view,
      like,
    }),
    [current, playing, position, duration, load, step, view, like],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
