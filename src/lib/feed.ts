import { supabase } from './supabase'

export interface MediaItem {
  id: number
  kind: 'image' | 'video'
  path: string
  width: number | null
  height: number | null
}

export interface PollOption {
  id: number
  text: string
  votes: number
}

export interface PollData {
  question: string
  multiple: boolean
  closes_at: string | null
  closed: boolean
  total_voters: number
  my_votes: number[]
  options: PollOption[]
}

export interface RepostData {
  deleted: boolean
  id?: number
  author_id?: string
  author_username?: string
  author_name?: string
  author_verified?: boolean
  body?: string
  is_nsfw?: boolean
  locked?: boolean
  created_at?: string
  media?: MediaItem[]
}

export interface Post {
  id: number
  author_id: string
  author_username: string
  author_name: string
  author_avatar: string | null
  author_verified: boolean
  body: string
  is_nsfw: boolean
  locked: boolean
  created_at: string
  edited_at: string | null
  like_count: number
  comment_count: number
  repost_count: number
  liked: boolean
  reposted: boolean
  media: MediaItem[]
  poll: PollData | null
  repost: RepostData | null
}

export interface CommentRow {
  id: number
  parent_id: number | null
  author_id: string
  author_username: string
  author_name: string
  author_avatar: string | null
  author_verified: boolean
  body: string
  deleted: boolean
  created_at: string
  like_count: number
  liked: boolean
}

export interface PublicUser {
  id: string
  username: string
  display_name: string
  bio: string
  avatar_url: string | null
  is_verified: boolean
  is_system: boolean
  created_at: string
  followers: number
  following: number
  posts: number
  i_follow: boolean
  follows_me: boolean
  i_blocked: boolean
  blocked_me: boolean
  banner_url?: string | null
  public_id?: number | null
}

export const BUCKET = 'post-media'
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024

export function mediaUrl(path: string): string {
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}

export function postLink(id: number): string {
  return `${window.location.origin}/p/${id}`
}

/** Число (bigint приходит строкой) */
export function num(v: unknown): number {
  return Number(v ?? 0)
}

export function normalizePost(r: Record<string, unknown>): Post {
  const p = r as unknown as Post
  return {
    ...p,
    id: num(p.id),
    like_count: num(p.like_count),
    comment_count: num(p.comment_count),
    repost_count: num(p.repost_count),
    media: p.media ?? [],
  }
}

export function normalizeComment(r: Record<string, unknown>): CommentRow {
  const c = r as unknown as CommentRow
  return { ...c, id: num(c.id), parent_id: c.parent_id === null ? null : num(c.parent_id), like_count: num(c.like_count) }
}

/** Сжатие фото в браузере: длинная сторона до 1920, JPEG 0.85. GIF и мелкие файлы не трогаем */
export async function compressImage(file: File): Promise<File> {
  if (file.type === 'image/gif' || file.size < 400 * 1024) return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height))
    const w = Math.round(bmp.width * scale)
    const h = Math.round(bmp.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close()
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}

export interface UploadedMedia {
  kind: 'image' | 'video'
  path: string
  width: number | null
  height: number | null
  size: number
}

function measure(file: File, kind: 'image' | 'video'): Promise<{ w: number | null; h: number | null }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const done = (w: number | null, h: number | null) => {
      URL.revokeObjectURL(url)
      resolve({ w, h })
    }
    if (kind === 'image') {
      const img = new Image()
      img.onload = () => done(img.naturalWidth, img.naturalHeight)
      img.onerror = () => done(null, null)
      img.src = url
    } else {
      const v = document.createElement('video')
      v.preload = 'metadata'
      v.onloadedmetadata = () => done(v.videoWidth || null, v.videoHeight || null)
      v.onerror = () => done(null, null)
      v.src = url
    }
  })
}

export async function uploadMedia(userId: string, original: File): Promise<UploadedMedia> {
  const kind: 'image' | 'video' = original.type.startsWith('video/') ? 'video' : 'image'
  if (kind === 'video' && original.size > MAX_VIDEO_BYTES) throw new Error('video_too_big')
  const file = kind === 'image' ? await compressImage(original) : original
  const { w, h } = await measure(file, kind)
  const ext = (file.name.split('.').pop() ?? (kind === 'image' ? 'jpg' : 'mp4')).toLowerCase().replace(/[^a-z0-9]/g, '')
  const path = `${userId}/${crypto.randomUUID()}.${ext || 'bin'}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false })
  if (error) throw error
  return { kind, path, width: w, height: h, size: file.size }
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'только что'
  if (s < 3600) return `${Math.floor(s / 60)} мин`
  if (s < 86400) return `${Math.floor(s / 3600)} ч`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} дн`
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })
}
