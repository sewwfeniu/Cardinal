import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export interface CardInfo {
  show_card: boolean
  design: string | null
}

/** Состояние карты пользователя: показывается ли она другим и какой у неё дизайн */
export function useCard(userId: string | undefined): { card: CardInfo | null; reload: () => void } {
  const [card, setCard] = useState<CardInfo | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!userId) return
    let alive = true
    void supabase.rpc('card_public', { _uid: userId }).then(({ data }) => {
      const row = (Array.isArray(data) ? data[0] : data) as CardInfo | undefined
      if (alive) setCard(row ?? { show_card: true, design: 'cardinal' })
    })
    return () => {
      alive = false
    }
  }, [userId, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { card, reload }
}
