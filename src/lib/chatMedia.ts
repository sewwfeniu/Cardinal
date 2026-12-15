import { useEffect, useState } from 'react'
import { compressImage } from './feed'
import { supabase } from './supabase'
import type { Attachment, MessageKind } from './types'

export const CHAT_BUCKET = 'chat-media'
export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const MAX_VOICE_SECONDS = 600

export function kindOfFile(file: File): MessageKind {
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') return 'image'
  if (file.type.startsWith('video/')) return 'video'
  return 'file'
}

function safeName(name: string): string {
  const ext = (name.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)
  return `${crypto.randomUUID()}${ext ? '.' + ext : ''}`
}

function baseMime(type: string): string {
  const m = type.split(';')[0].trim().toLowerCase()
  return /^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,80}$/.test(m) ? m : 'application/octet-stream'
}

function measure(file: File, kind: MessageKind): Promise<{ w?: number; h?: number }> {
  return new Promise((resolve) => {
    if (kind !== 'image' && kind !== 'video') return resolve({})
    const url = URL.createObjectURL(file)
    const done = (w?: number, h?: number) => {
      URL.revokeObjectURL(url)
      resolve({ w: w || undefined, h: h || undefined })
    }
    if (kind === 'image') {
      const img = new Image()
      img.onload = () => done(img.naturalWidth, img.naturalHeight)
      img.onerror = () => done()
      img.src = url
    } else {
      const v = document.createElement('video')
      v.preload = 'metadata'
      v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight)
      v.onerror = () => done()
      v.src = url
    }
  })
}

export interface Uploaded {
  kind: MessageKind
  attachment: Attachment
}

/** Загружает файл в папку {chat_id}/{user_id}/ приватного хранилища и возвращает данные вложения */
export async function uploadChatFile(chatId: string, userId: string, original: File, opts?: { voiceSeconds?: number }): Promise<Uploaded> {
  const isVoice = opts?.voiceSeconds !== undefined
  const kind: MessageKind = isVoice ? 'voice' : kindOfFile(original)
  const file = kind === 'image' ? await compressImage(original) : original
  const limit = isVoice ? 10 * 1024 * 1024 : MAX_FILE_BYTES
  if (file.size > limit) throw new Error('file_too_big')
  if (file.size === 0) throw new Error('invalid_attachment')
  const { w, h } = await measure(file, kind)
  const path = `${chatId}/${userId}/${safeName(file.name)}`
  const mime = baseMime(file.type)
  const { error } = await supabase.storage.from(CHAT_BUCKET).upload(path, file, { contentType: mime, upsert: false })
  if (error) throw error
  return {
    kind,
    attachment: {
      path,
      name: isVoice ? undefined : original.name.slice(0, 200),
      size: file.size,
      mime,
      duration: isVoice ? Math.round((opts?.voiceSeconds ?? 0) * 10) / 10 : undefined,
      width: w,
      height: h,
    },
  }
}

// ---- временные ссылки на приватные файлы ----

const cache = new Map<string, { url: string; exp: number }>()
const TTL = 3600

export async function signedUrl(path: string): Promise<string | null> {
  const hit = cache.get(path)
  if (hit && hit.exp > Date.now() + 60_000) return hit.url
  const { data, error } = await supabase.storage.from(CHAT_BUCKET).createSignedUrl(path, TTL)
  if (error || !data) return null
  cache.set(path, { url: data.signedUrl, exp: Date.now() + TTL * 1000 })
  return data.signedUrl
}

export function useSignedUrl(path: string | undefined): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({ url: null, failed: false })
  useEffect(() => {
    if (!path) return
    let cancelled = false
    void signedUrl(path).then((url) => {
      if (!cancelled) setState({ url, failed: url === null })
    })
    return () => {
      cancelled = true
    }
  }, [path])
  return state
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} Б`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} КБ`
  return `${(n / 1024 / 1024).toFixed(1)} МБ`
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// ---- запись голоса ----

export function voiceSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}

export interface Recording {
  stop: () => Promise<{ file: File; seconds: number }>
  cancel: () => void
}

export async function startRecording(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m))
  const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
  const chunks: Blob[] = []
  const started = Date.now()
  rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
  rec.start()
  const release = () => stream.getTracks().forEach((t) => t.stop())
  return {
    stop: () =>
      new Promise((resolve, reject) => {
        rec.onstop = () => {
          release()
          const type = rec.mimeType || mimeType || 'audio/webm'
          const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
          const blob = new Blob(chunks, { type })
          if (blob.size === 0) return reject(new Error('empty'))
          resolve({ file: new File([blob], `voice.${ext}`, { type }), seconds: (Date.now() - started) / 1000 })
        }
        rec.stop()
      }),
    cancel: () => {
      rec.onstop = null
      try {
        rec.stop()
      } catch {
        /* уже остановлена */
      }
      release()
    },
  }
}
