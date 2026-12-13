export type TickState = 'sending' | 'sent' | 'read' | 'failed'

/** Статус исходящего сообщения: часы → одна галочка → две галочки (прочитано) */
export function Ticks({ state }: { state: TickState }) {
  const common = { width: 16, height: 12, viewBox: '0 0 16 12', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

  if (state === 'sending') {
    return (
      <svg className="ticks" {...common} viewBox="0 0 16 12" aria-label="Отправляется">
        <circle cx="8" cy="6" r="4.4" />
        <path d="M8 3.8V6l1.6 1" />
      </svg>
    )
  }
  if (state === 'failed') {
    return (
      <svg className="ticks failed" {...common} aria-label="Не отправлено">
        <circle cx="8" cy="6" r="4.8" />
        <path d="M8 3.6v3M8 8.4v.1" />
      </svg>
    )
  }
  if (state === 'read') {
    return (
      <svg className="ticks read" {...common} aria-label="Прочитано">
        <path d="M1.5 6.4l2.8 2.8L9.6 3.4" />
        <path d="M7.2 8.6l.6.6 5.9-6" />
      </svg>
    )
  }
  return (
    <svg className="ticks" {...common} aria-label="Отправлено">
      <path d="M3 6.4l3 3 6.4-6.4" />
    </svg>
  )
}
