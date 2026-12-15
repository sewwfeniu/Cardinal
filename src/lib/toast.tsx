import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../components/Icon'

interface Toast {
  id: number
  text: string
  kind: 'ok' | 'error'
}

const Ctx = createContext<{ show: (text: string, kind?: 'ok' | 'error') => void }>({ show: () => {} })

/** Короткие уведомления внизу экрана: «Скопировано», «Подарок куплен» */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const seq = useRef(0)

  const show = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    const id = ++seq.current
    setItems((l) => [...l.slice(-2), { id, text, kind }])
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), kind === 'error' ? 5000 : 2600)
  }, [])

  const value = useMemo(() => ({ show }), [show])
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toast-host" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast glass-strong ${t.kind}`}>
            <Icon name={t.kind === 'ok' ? 'check' : 'info'} size={18} />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

export function useToast() {
  return useContext(Ctx)
}
