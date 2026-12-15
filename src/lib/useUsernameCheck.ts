import { useEffect, useState } from 'react'
import { supabase } from './supabase'

export type UsernameState = { code: string; checking: boolean }

/** Проверяет юзернейм на сервере (стандарты + занятость + коллекционные) с задержкой ввода */
export function useUsernameCheck(value: string): UsernameState {
  const [state, setState] = useState<UsernameState>({ code: '', checking: false })

  useEffect(() => {
    const name = value.trim().replace(/^@/, '')
    if (name === '') {
      setState({ code: '', checking: false })
      return
    }
    let cancelled = false
    setState((s) => ({ ...s, checking: true }))
    const t = setTimeout(() => {
      void supabase.rpc('check_username', { _u: name }).then(({ data, error }) => {
        if (cancelled) return
        setState({ code: error ? 'error' : String(data), checking: false })
      })
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [value])

  return state
}
