import { useId } from 'react'

/** Логотип звезды Cardinal: золотая монета с гранёной звездой */
export function StarIcon({ size = 16, className }: { size?: number; className?: string }) {
  const id = useId()
  return (
    <svg className={`coin ${className ?? ''}`} viewBox="0 0 32 32" width={size} height={size} role="img" aria-label="звёзды">
      <defs>
        <linearGradient id={`${id}a`} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffe9a0" />
          <stop offset=".55" stopColor="#ffb938" />
          <stop offset="1" stopColor="#e07d10" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="16" y1="6" x2="16" y2="27" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fffbe8" />
          <stop offset="1" stopColor="#ffd45e" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="15" fill={`url(#${id}a)`} />
      <circle cx="16" cy="16" r="12.6" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="1" />
      <path d="M16 6.2l2.9 6 6.6.9-4.8 4.6 1.2 6.5L16 21l-5.9 3.2 1.2-6.5-4.8-4.6 6.6-.9z" fill={`url(#${id}b)`} stroke="#c9770d" strokeOpacity=".55" strokeWidth=".8" strokeLinejoin="round" />
      <path d="M16 6.2v14.8M10.1 12.2l5.9 4.6 5.9-4.6" stroke="#e39a1c" strokeOpacity=".35" strokeWidth=".7" fill="none" />
    </svg>
  )
}

/** Логотип crest: щит с короной и вымпелом, фирменная валюта Cardinal */
export function CrestIcon({ size = 16, className }: { size?: number; className?: string }) {
  const id = useId()
  return (
    <svg className={`coin ${className ?? ''}`} viewBox="0 0 32 32" width={size} height={size} role="img" aria-label="crest">
      <defs>
        <linearGradient id={`${id}s`} x1="6" y1="2" x2="26" y2="31" gradientUnits="userSpaceOnUse">
          <stop stopColor="#8fa8ff" />
          <stop offset=".5" stopColor="#4f6df0" />
          <stop offset="1" stopColor="#3a2fb5" />
        </linearGradient>
        <linearGradient id={`${id}g`} x1="16" y1="6" x2="16" y2="16" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fff3c2" />
          <stop offset="1" stopColor="#ffbf3f" />
        </linearGradient>
      </defs>
      <path d="M16 1.5l12 3.6v10.2c0 8-5 13.2-12 15.7C9 28.5 4 23.300 4 15.300V5.100z" fill={`url(#${id}s)`} />
      <path d="M16 3.700l10 3v8.600c0 6.700-4.100 11.200-10 13.500-5.900-2.300-10-6.800-10-13.500V6.700z" fill="none" stroke="#fff" strokeOpacity=".45" strokeWidth="1" />
      <path d="M9.500 14.500l1.200-5.600 3.100 3 2.200-4.300 2.200 4.300 3.100-3 1.200 5.600z" fill={`url(#${id}g)`} stroke="#b77a10" strokeOpacity=".5" strokeWidth=".6" strokeLinejoin="round" />
      <rect x="9.500" y="15.600" width="13" height="2.400" rx="1.200" fill={`url(#${id}g)`} />
      <path d="M12.500 20.500h7l-3.500 5.500z" fill="#fff" fillOpacity=".85" />
    </svg>
  )
}

/** «1 200 ⭐» в одну строку */
export function Stars({ n, size = 14 }: { n: number; size?: number }) {
  return (
    <span className="amount">
      {Number(n).toLocaleString('ru-RU')}
      <StarIcon size={size} />
    </span>
  )
}

export function Crest({ n, digits = 3, size = 14 }: { n: number; digits?: number; size?: number }) {
  return (
    <span className="amount">
      {Number(n).toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: digits })}
      <CrestIcon size={size} />
    </span>
  )
}
