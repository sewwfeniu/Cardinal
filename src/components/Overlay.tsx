import { useEffect, useRef, type ReactNode } from 'react'

// Стек открытых окон: Esc закрывает только верхнее
const stack: Array<() => void> = []

interface Props {
  onClose: () => void
  children: ReactNode
  /** «card»: сильное размытие фона, окно без рамки (карта по центру) */
  variant?: 'card'
}

/**
 * Подложка модального окна.
 * Закрывается кликом по фону только если и нажатие, и отпускание были на фоне
 * (иначе выделение текста мышью, закончившееся за пределами окна, закрывало бы его).
 * Esc закрывает верхнее окно. Прокрутка страницы под окном блокируется.
 */
export function Overlay({ onClose, children, variant }: Props) {
  const downOnSelf = useRef(false)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const fn = () => closeRef.current()
    stack.push(fn)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stack[stack.length - 1] === fn) {
        e.stopPropagation()
        fn()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      const i = stack.indexOf(fn)
      if (i >= 0) stack.splice(i, 1)
    }
  }, [])

  return (
    <div
      className={variant === 'card' ? 'overlay card-overlay' : 'overlay'}
      role="presentation"
      onMouseDown={(e) => {
        downOnSelf.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnSelf.current) onClose()
        downOnSelf.current = false
      }}
    >
      {children}
    </div>
  )
}
