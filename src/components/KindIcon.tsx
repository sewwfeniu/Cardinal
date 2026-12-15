import type { ChatKind } from '../lib/types'

/** Маленький значок типа чата: канал (рупор) и группа (люди) */
export function KindIcon({ kind }: { kind: ChatKind }) {
  if (kind === 'direct') return null
  return (
    <svg className="kind-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label={kind === 'channel' ? 'Канал' : 'Группа'}>
      {kind === 'channel' ? (
        <>
          <path d="M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1z" />
          <path d="M17 9a4 4 0 0 1 0 6" />
        </>
      ) : (
        <>
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3 19c.8-3 3.2-4.5 6-4.5s5.2 1.5 6 4.5" />
          <path d="M16 5.2a3 3 0 0 1 0 5.6M18 14.6c1.7.6 2.7 2 3 4.4" />
        </>
      )}
    </svg>
  )
}
