import { useCallback, useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { CardFace } from './CardFace'
import { Crest } from './Coin'
import { Icon } from './Icon'
import { Overlay } from './Overlay'

interface Design {
  id: string
  name: string
  descr: string
  price_crest: number
  owned: boolean
  active: boolean
}
type U = { id: string; display_name: string; username: string; avatar_url: string | null; is_verified: boolean }

/** Магазин дизайнов карты: покупка за crest, применение */
export function CardDesignsDialog({ user, balance, onClose, onChanged }: { user: U; balance: number; onClose: () => void; onChanged: () => void }) {
  const toast = useToast()
  const [list, setList] = useState<Design[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [left, setLeft] = useState(balance)

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('card_designs_list')
    if (e) return setError(errText(e))
    setList(((data ?? []) as Design[]).map((d) => ({ ...d, price_crest: Number(d.price_crest) })))
    const { data: w } = await supabase.from('wallets').select('crest').maybeSingle()
    if (w) setLeft(Number((w as { crest: number }).crest))
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function act(d: Design) {
    setBusy(d.id)
    setError('')
    const { error: e } = d.owned ? await supabase.rpc('set_card_design', { _id: d.id }) : await supabase.rpc('buy_card_design', { _id: d.id })
    setBusy(null)
    if (e) return setError(errText(e))
    toast.show(d.owned ? `Дизайн «${d.name}» применён` : `Куплен дизайн «${d.name}»`)
    onChanged()
    await load()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal wide" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Дизайны карты</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Ваш баланс: <Crest n={left} digits={3} />. Дизайн покупается один раз и остаётся с вами. Его видят все, кому вы показываете карту.
        </p>
        {error && <p className="msg-error">{error}</p>}
        {list === null ? (
          <div className="skeleton" style={{ height: 180 }} />
        ) : (
          <div className="design-grid">
            {list.map((d) => (
              <div key={d.id} className={`design-item${d.active ? ' on' : ''}`}>
                <CardFace user={user} design={d.id} compact balance={undefined} />
                <div className="design-meta">
                  <div>
                    <b>{d.name}</b>
                    <div className="muted small">{d.descr}</div>
                  </div>
                  {d.active ? (
                    <span className="design-now">Выбран</span>
                  ) : (
                    <button className={`btn ${d.owned ? '' : 'btn-primary'}`} disabled={busy !== null} aria-busy={busy === d.id} onClick={() => void act(d)}>
                      {d.owned ? 'Применить' : <Crest n={d.price_crest} digits={3} />}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Overlay>
  )
}
