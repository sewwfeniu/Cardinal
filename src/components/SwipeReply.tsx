import { useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icon'

/**
 * Жест «смахнуть сообщение влево — ответить» (как в Telegram).
 * Сдвиг следует за пальцем с сопротивлением; после порога срабатывает лёгкая вибрация.
 */
export function SwipeReply({ onReply, disabled, children, className }: { onReply: () => void; disabled?: boolean; children: ReactNode; className?: string }) {
  const start = useRef<{ x: number; y: number } | null>(null)
  const locked = useRef<'h' | 'v' | null>(null)
  const fired = useRef(false)
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const THRESHOLD = 64

  function onStart(e: React.TouchEvent) {
    if (disabled) return
    const t = e.touches[0]
    start.current = { x: t.clientX, y: t.clientY }
    locked.current = null
    fired.current = false
  }
  function onMove(e: React.TouchEvent) {
    if (!start.current) return
    const t = e.touches[0]
    const mx = t.clientX - start.current.x
    const my = t.clientY - start.current.y
    if (!locked.current) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return
      locked.current = Math.abs(mx) > Math.abs(my) * 1.4 && mx < 0 ? 'h' : 'v'
    }
    if (locked.current !== 'h') return
    setDragging(true)
    // сопротивление: чем дальше, тем туже
    const eased = -Math.min(96, Math.pow(-mx, 0.86))
    setDx(eased)
    if (!fired.current && -mx >= THRESHOLD) {
      fired.current = true
      try {
        navigator.vibrate?.(10)
      } catch {
        /* вибрации нет */
      }
    }
  }
  function onEnd() {
    if (fired.current) onReply()
    start.current = null
    locked.current = null
    setDragging(false)
    setDx(0)
  }

  const progress = Math.min(1, -dx / 56)
  return (
    <div className={`swipe-row ${className ?? ''}`} onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={onEnd}>
      <span className="swipe-hint" style={{ opacity: progress, transform: `scale(${0.6 + progress * 0.4})` }} aria-hidden>
        <Icon name="back" size={16} />
      </span>
      <div className="swipe-body" style={{ transform: `translateX(${dx}px)`, transition: dragging ? 'none' : 'transform 0.3s var(--ease-spring)' }}>
        {children}
      </div>
    </div>
  )
}
