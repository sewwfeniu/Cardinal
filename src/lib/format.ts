const LOCALE = 'ru-RU'

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })
}

export function formatListTime(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return formatTime(iso)
  const days = (now.getTime() - d.getTime()) / 86_400_000
  if (days < 7) return d.toLocaleDateString(LOCALE, { weekday: 'short' })
  return d.toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: '2-digit' })
}

export function formatDay(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Сегодня'
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return 'Вчера'
  return d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function formatJoined(iso: string): string {
  return new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' })
}

/** Остаток времени: «2 д. 3 ч.», «15 мин.», «40 сек.» */
export function formatRemaining(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d} д. ${h} ч.`
  if (h > 0) return `${h} ч. ${m} мин.`
  if (m > 0) return `${m} мин. ${s % 60} сек.`
  return `${s} сек.`
}

/** Статус присутствия собеседника */
export function formatPresence(p: { visible: boolean; online: boolean | null; last_seen_at: string | null } | null): string {
  if (!p) return ''
  if (!p.visible) return 'был(а) недавно'
  if (p.online) return 'в сети'
  if (!p.last_seen_at) return 'давно не был(а)'
  const d = new Date(p.last_seen_at)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return `был(а) в ${formatTime(p.last_seen_at)}`
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return `был(а) вчера в ${formatTime(p.last_seen_at)}`
  return `был(а) ${d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' })}`
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const first = Array.from(parts[0])[0] ?? '?'
  const second = parts.length > 1 ? (Array.from(parts[1])[0] ?? '') : ''
  return (first + second).toUpperCase()
}

/** Спокойный (не неоновый) градиент аватара, стабильный для одного и того же seed */
export function avatarGradient(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  const hue = h % 360
  return `linear-gradient(145deg, hsl(${hue} 48% 64%), hsl(${(hue + 28) % 360} 46% 50%))`
}
