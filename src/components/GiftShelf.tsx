import { useCallback, useEffect, useState } from 'react'
import { normalizeGift, type Gift } from '../lib/gifts'
import { supabase } from '../lib/supabase'
import { GiftArt } from './GiftArt'
import { GiftDialog } from './GiftDialog'
import { Stars } from './Coin'

/** Полка с подарками пользователя (в профиле) */
export function GiftShelf({ userId, reloadKey = 0, emptyText }: { userId: string; reloadKey?: number; emptyText?: string }) {
  const [gifts, setGifts] = useState<Gift[] | null>(null)
  const [open, setOpen] = useState<Gift | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('gift_list', { _where_owner: userId, _only_listed: false, _model: null, _limit: 100 })
    setGifts(((data ?? []) as Record<string, unknown>[]).map(normalizeGift))
  }, [userId])

  useEffect(() => {
    void load()
  }, [load, reloadKey])

  if (gifts === null) return <div className="skeleton" style={{ height: 80 }} />
  if (gifts.length === 0) return <p className="muted">{emptyText ?? 'Подарков пока нет.'}</p>
  return (
    <>
      <div className="shelf">
        {gifts.map((g) => (
          <button key={g.id} className={`shelf-item${g.hidden ? ' dim' : ''}`} onClick={() => setOpen(g)} title={g.model_name}>
            <GiftArt model={g.model_id} backdrop={g.backdrop} pattern={g.pattern} variant={g.variant} rarity={g.rarity} size={72} />
            {g.pinned && <span className="shelf-pin" />}
            {g.listed_price && <span className="shelf-price"><Stars n={g.listed_price} size={12} /></span>}
          </button>
        ))}
      </div>
      {open && <GiftDialog gift={open} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </>
  )
}
