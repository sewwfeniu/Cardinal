import { useCallback, useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { Crest } from './Coin'
import { Icon } from './Icon'
import { Overlay } from './Overlay'

interface Item {
  id: string
  kind: 'frame' | 'theme'
  name: string
  descr: string
  price_crest: number
  owned: boolean
  active: boolean
}

/** Оформление профиля: рамки аватара и темы фона. Покупка за crest, применение сразу. */
export function ProfileLookDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const toast = useToast()
  const [kind, setKind] = useState<'frame' | 'theme'>('frame')
  const [list, setList] = useState<Item[] | null>(null)
  const [balance, setBalance] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    const { data, error: e } = await supabase.rpc('cosmetics_list', { _kind: kind })
    if (e) {
      setList([])
      return setError(errText(e))
    }
    setList(((data ?? []) as Item[]).map((d) => ({ ...d, price_crest: Number(d.price_crest) })))
    const { data: w } = await supabase.from('wallets').select('crest').maybeSingle()
    if (w) setBalance(Number((w as { crest: number }).crest))
  }, [kind])
  useEffect(() => {
    setList(null)
    void load()
  }, [load])

  async function act(d: Item) {
    setBusy(d.id)
    setError('')
    const { error: e } = d.owned ? await supabase.rpc('set_cosmetic', { _kind: d.kind, _id: d.id }) : await supabase.rpc('buy_cosmetic', { _id: d.id })
    setBusy(null)
    if (e) return setError(errText(e))
    toast.show(d.owned ? `«${d.name}» применено` : `Куплено: «${d.name}»`)
    onChanged()
    await load()
  }
  async function remove(d: Item) {
    setBusy(d.id)
    const { error: e } = await supabase.rpc('set_cosmetic', { _kind: d.kind, _id: null })
    setBusy(null)
    if (e) return setError(errText(e))
    onChanged()
    await load()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal wide" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Оформление профиля</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        <div className="seg glass" role="tablist">
          <button role="tab" aria-selected={kind === 'frame'} className={kind === 'frame' ? 'on' : ''} onClick={() => setKind('frame')}>
            Рамки
          </button>
          <button role="tab" aria-selected={kind === 'theme'} className={kind === 'theme' ? 'on' : ''} onClick={() => setKind('theme')}>
            Темы
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Ваш баланс: <Crest n={balance} digits={3} />. Покупка один раз, остаётся навсегда. Рамку и тему видят все, кто открывает ваш профиль.
        </p>
        {error && <p className="msg-error">{error}</p>}
        {list === null ? (
          <div className="skeleton" style={{ height: 180 }} />
        ) : (
          <div className="look-grid">
            {list.map((d) => (
              <div key={d.id} className={`look-item${d.active ? ' on' : ''}`}>
                {d.kind === 'frame' ? (
                  <span className={`avatar-ringed ${d.id}`}>
                    <span className="avatar look-sample">Aa</span>
                  </span>
                ) : (
                  <div className={`look-theme ${d.id}`} />
                )}
                <b>{d.name}</b>
                <span className="muted small">{d.descr}</span>
                {d.active ? (
                  <button className="btn" disabled={busy !== null} onClick={() => void remove(d)}>
                    Снять
                  </button>
                ) : (
                  <button className={`btn ${d.owned ? '' : 'btn-primary'}`} disabled={busy !== null} aria-busy={busy === d.id} onClick={() => void act(d)}>
                    {d.owned ? 'Применить' : <Crest n={d.price_crest} digits={3} />}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Overlay>
  )
}
