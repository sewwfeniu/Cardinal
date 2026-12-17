export interface GiftModel {
  id: string
  name: string
  price_stars: number
  upgrade_cost: number
  total_supply: number | null
  minted: number
  is_active: boolean
  sort: number
}

export interface Gift {
  id: number
  model_id: string
  model_name: string
  serial: number
  total_supply: number | null
  owner_id: string
  sender_id: string | null
  sender_name: string | null
  hide_sender: boolean
  message: string | null
  hidden: boolean
  pinned: boolean
  upgraded: boolean
  backdrop: string | null
  pattern: string | null
  rarity: 'common' | 'rare' | 'epic' | 'legendary' | null
  listed_price: number | null
  base_price: number
  upgrade_cost: number
  created_at: string
  owner_username: string
  owner_name: string
  variant: string | null
  variant_pm: number | null
  backdrop_pm: number | null
  pattern_pm: number | null
  is_status: boolean
}

export interface GiftEvent {
  kind: 'sent' | 'upgraded' | 'sold' | 'converted' | 'transferred'
  from_name: string | null
  to_name: string | null
  price: number | null
  created_at: string
}

export interface NumberRow {
  num: string
  price: number | null
  owner_id: string | null
  owner_name: string | null
  owner_username: string | null
  from_cardinal: boolean
  mine: boolean
  active: boolean
}

export interface LeaderRow {
  rank: number
  user_id: string
  display_name: string
  username: string
  avatar_url: string | null
  is_verified: boolean
  score: number
  me: boolean
}

export const RARITY_LABEL: Record<string, string> = { common: 'Обычный', rare: 'Редкий', epic: 'Эпический', legendary: 'Легендарный' }

/** Цвета фонов улучшенных подарков (ключ приходит с сервера) */
export const BACKDROPS: Record<string, [string, string]> = {
  sky: ['#bcd8ff', '#8fb4f5'],
  mint: ['#bff0dc', '#86d6bb'],
  peach: ['#ffd9c2', '#f5a98a'],
  lilac: ['#e1d0ff', '#b79af0'],
  sand: ['#f1e3c4', '#d9c08c'],
  rose: ['#ffd0dc', '#f09ab4'],
  ocean: ['#5aa0e8', '#2a63b8'],
  forest: ['#5fbf86', '#2b7c58'],
  amber: ['#f6c25a', '#d2872a'],
  berry: ['#c76ab8', '#7e3a96'],
  dusk: ['#7b6cf0', '#3a2d8f'],
  aurora: ['#4fd1c2', '#4a6cf0'],
  ember: ['#f27a5a', '#a8233f'],
  obsidian: ['#3a3f52', '#0f111a'],
  pearl: ['#fdfbff', '#d4cfe8'],
}

export const VARIANT_LABEL: Record<string, string> = {
  classic: 'Классика', sunset: 'Закат', mint: 'Мята', azure: 'Лазурь', orchid: 'Орхидея', ruby: 'Рубин', golden: 'Золото', void: 'Бездна',
}
export const PATTERN_LABEL: Record<string, string> = {
  dots: 'Точки', rings: 'Кольца', waves: 'Волны', sparks: 'Искры', grid: 'Сетка', petals: 'Лепестки', stripes: 'Полосы', rays: 'Лучи',
}
export const BACKDROP_LABEL: Record<string, string> = {
  sky: 'Небо', mint: 'Мята', peach: 'Персик', lilac: 'Сирень', sand: 'Песок', rose: 'Роза', ocean: 'Океан', forest: 'Лес',
  amber: 'Янтарь', berry: 'Ягода', dusk: 'Сумерки', aurora: 'Аврора', ember: 'Угли', obsidian: 'Обсидиан', pearl: 'Жемчуг',
}

/** Промилле → «2,5%» */
export function pmText(pm: number | null | undefined): string {
  if (!pm) return ''
  const v = pm / 10
  return `${v.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`
}

export function giftSrc(modelId: string): string {
  return `/gifts/${modelId}.svg`
}

export function stars(n: number): string {
  return Number(n).toLocaleString('ru-RU')
}

export function normalizeGift(r: Record<string, unknown>): Gift {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))
  return {
    ...(r as unknown as Gift),
    id: Number(r.id),
    serial: Number(r.serial),
    total_supply: n(r.total_supply),
    listed_price: n(r.listed_price),
    base_price: Number(r.base_price),
    upgrade_cost: Number(r.upgrade_cost),
    variant_pm: n(r.variant_pm),
    backdrop_pm: n(r.backdrop_pm),
    pattern_pm: n(r.pattern_pm),
  }
}

/** Мягкая заливка профиля по фону подарка-статуса */
export function backdropTint(key: string | null | undefined): string | undefined {
  const c = key ? BACKDROPS[key] : undefined
  return c ? `linear-gradient(165deg, ${c[0]}99, ${c[1]}55 60%, transparent)` : undefined
}
