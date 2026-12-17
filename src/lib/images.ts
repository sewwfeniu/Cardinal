import { supabase } from './supabase'

export const AVATAR_BUCKET = 'avatars'

/** Обрезка «cover» и сжатие в JPEG на устройстве */
async function renderCover(file: File, w: number, h: number): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  const scale = Math.max(w / bmp.width, h / bmp.height)
  const dw = bmp.width * scale
  const dh = bmp.height * scale
  ctx.drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh)
  bmp.close()
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.88))
  if (!blob) throw new Error('encode')
  return blob
}

function pathOf(url: string | null | undefined): string | null {
  const m = url?.match(/\/storage\/v1\/object\/public\/avatars\/(.+)$/)
  return m ? decodeURIComponent(m[1]) : null
}

/** Загружает фото профиля (квадрат 512) или баннер (1200×400) и прописывает ссылку в профиле. Возвращает текст ошибки или null */
export async function uploadProfileImage(userId: string, file: File, kind: 'avatar' | 'banner', previous: string | null): Promise<string | null> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) return 'Выберите фото JPG, PNG или WebP'
  if (file.size > 25 * 1024 * 1024) return 'Файл слишком большой'
  try {
    const blob = await renderCover(file, kind === 'avatar' ? 512 : 1200, kind === 'avatar' ? 512 : 400)
    const path = `${userId}/${kind}-${Date.now()}.jpg`
    const up = await supabase.storage.from(AVATAR_BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
    if (up.error) return 'Не удалось загрузить фото. Проверьте соединение'
    const url = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl
    const col = kind === 'avatar' ? 'avatar_url' : 'banner_url'
    const { error } = await supabase.from('profiles').update({ [col]: url }).eq('id', userId)
    if (error) return 'Не удалось сохранить фото'
    const old = pathOf(previous)
    if (old) void supabase.storage.from(AVATAR_BUCKET).remove([old])
    return null
  } catch {
    return 'Не удалось обработать фото'
  }
}

export async function removeProfileImage(userId: string, kind: 'avatar' | 'banner', previous: string | null): Promise<string | null> {
  const col = kind === 'avatar' ? 'avatar_url' : 'banner_url'
  const { error } = await supabase.from('profiles').update({ [col]: null }).eq('id', userId)
  if (error) return 'Не удалось убрать фото'
  const old = pathOf(previous)
  if (old) void supabase.storage.from(AVATAR_BUCKET).remove([old])
  return null
}
