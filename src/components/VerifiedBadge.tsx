import { useId } from 'react'
import { useBadge } from '../lib/badges'
import { giftSrc } from '../lib/gifts'
import { BACKDROPS } from '../lib/gifts'

type Style = 'blue' | 'black' | 'gold'

const PALETTE: Record<Style, { a: string; b: string; ring: string }> = {
  blue: { a: '#5aa2ff', b: '#2563eb', ring: '#bcd6ff' },
  black: { a: '#4a4f5c', b: '#0b0d12', ring: '#9aa0b0' },
  gold: { a: '#ffd35a', b: '#e08a0a', ring: '#fff0b8' },
}

const LABEL: Record<Style, string> = {
  blue: 'Подтверждённый аккаунт',
  black: 'Создатель Cardinal',
  gold: 'Официальный аккаунт',
}

/** Галочка-печать: зубчатый ободок, градиент, блик. Цвет: синий, чёрный (создатель) или золотой (официальный) */
export function VerifiedBadge({ size = 16, style = 'blue' }: { size?: number; style?: Style }) {
  const id = useId()
  const c = PALETTE[style]
  return (
    <svg className="verified" viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={LABEL[style]}>
      <defs>
        <linearGradient id={`${id}g`} x1="3" y1="2" x2="21" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor={c.a} />
          <stop offset="1" stopColor={c.b} />
        </linearGradient>
      </defs>
      <path
        d="M12 1.2l2.3 1.9 2.9-.3 1.200 2.700 2.700 1.200-.3 2.900L22.800 12l-1.900 2.300.3 2.900-2.700 1.200-1.200 2.700-2.900-.3L12 22.800l-2.300-1.900-2.900.3-1.200-2.700-2.700-1.200.3-2.900L1.200 12l1.900-2.300-.3-2.900 2.700-1.200 1.200-2.700 2.900.3z"
        fill={`url(#${id}g)`}
        stroke={c.ring}
        strokeOpacity={style === 'black' ? 0.6 : 0.5}
        strokeWidth=".7"
        strokeLinejoin="round"
      />
      <path d="M6.500 6.200c2-2 5.800-3 8.800-1.800" stroke="#fff" strokeOpacity=".4" strokeWidth="1.200" strokeLinecap="round" fill="none" />
      <path d="M7.600 12.300l3 3 5.800-6.100" fill="none" stroke="#fff" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** «Мажор»: фиолетово-золотой гранёный камень рядом с именем */
export function MajorBadge({ size = 16 }: { size?: number }) {
  const id = useId()
  return (
    <svg className="verified major" viewBox="0 0 24 24" width={size} height={size} role="img" aria-label="Мажор">
      <defs>
        <linearGradient id={`${id}m`} x1="4" y1="2" x2="20" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor="#c58bff" />
          <stop offset=".55" stopColor="#7a3df0" />
          <stop offset="1" stopColor="#3a1a9e" />
        </linearGradient>
        <linearGradient id={`${id}r`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#ffe9a6" />
          <stop offset="1" stopColor="#e3a21d" />
        </linearGradient>
      </defs>
      <path d="M7 3h10l5 6.200L12 22 2 9.200z" fill={`url(#${id}m)`} stroke={`url(#${id}r)`} strokeWidth="1.300" strokeLinejoin="round" />
      <path d="M2.400 9.200h19.200M9.200 9.200L12 22l2.800-12.800M7 3l2.200 6.200M17 3l-2.200 6.200" stroke="#fff" strokeOpacity=".45" strokeWidth=".8" fill="none" strokeLinejoin="round" />
    </svg>
  )
}

/** Подарок-статус возле имени: маленькая плитка с фоном подарка */
export function StatusGift({ model, backdrop, title, size = 16 }: { model: string; backdrop: string | null; title: string; size?: number }) {
  const colors = backdrop ? BACKDROPS[backdrop] : undefined
  return (
    <span
      className="status-gift"
      title={title}
      style={{ width: size, height: size, background: colors ? `linear-gradient(150deg, ${colors[0]}, ${colors[1]})` : undefined }}
    >
      <img src={giftSrc(model)} alt="" width={size * 0.8} height={size * 0.8} draggable={false} />
    </span>
  )
}

/**
 * Все значки пользователя: галочка (цвет приходит с сервера) + подарок-статус.
 * `verified` — быстрый признак из уже загруженных данных, пока приходит ответ сервера.
 */
export function Badges({ userId, verified = false, size = 16 }: { userId?: string; verified?: boolean; size?: number }) {
  const b = useBadge(userId)
  // пока ответ сервера не пришёл, ничего не показываем: скрытая галочка не должна мелькать у других
  const showCheck = userId ? (b ? b.verified : false) : verified
  const style: Style = b?.style ?? 'blue'
  return (
    <>
      {showCheck && <VerifiedBadge size={size} style={style} />}
      {b?.major && <MajorBadge size={size} />}
      {b?.st_model && <StatusGift model={b.st_model} backdrop={b.st_backdrop} size={size + 2} title={`${b.st_name ?? 'Подарок'} #${b.st_serial ?? ''}`} />}
    </>
  )
}
