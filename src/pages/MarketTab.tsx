import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { Avatar } from '../components/Avatar'
import { GiftArt } from '../components/GiftArt'
import { GiftDialog } from '../components/GiftDialog'
import { SendGiftDialog } from '../components/SendGiftDialog'
import { Badges } from '../components/VerifiedBadge'
import { errText } from '../lib/api'
import { normalizeGift, stars, type Gift, type GiftModel, type LeaderRow, type NumberRow } from '../lib/gifts'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { Stars } from '../components/Coin'

type Section = 'shop' | 'lots' | 'numbers' | 'top'
const SECTIONS: Array<[Section, string]> = [
  ['shop', 'Магазин'],
  ['lots', 'Лоты'],
  ['numbers', 'Номера'],
  ['top', 'Рейтинг'],
]

export function MarketTab() {
  const [section, setSection] = useState<Section>('shop')
  return (
    <section className="glass tab-page">
      <header className="tab-head">
        <h1>Маркет</h1>
      </header>
      <div className="market-seg">
        <div className="seg" role="tablist">
          {SECTIONS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={section === k} className={section === k ? 'on' : ''} onClick={() => setSection(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="market-body" key={section}>
        {section === 'shop' && <Shop />}
        {section === 'lots' && <Lots />}
        {section === 'numbers' && <Numbers />}
        {section === 'top' && <Top />}
      </div>
    </section>
  )
}

function Shop() {
  const [models, setModels] = useState<GiftModel[]>([])
  const [loadError, setLoadError] = useState('')
  const [pick, setPick] = useState<string | null>(null)
  useEffect(() => {
    void supabase
      .from('gift_models')
      .select('*')
      .eq('is_active', true)
      .order('sort')
      .then(({ data, error: e }) => {
        if (e) setLoadError(errText(e, 'Не удалось загрузить подарки. Проверьте миграции и интернет.'))
        setModels((data ?? []) as GiftModel[])
      })
  }, [])
  return (
    <>
      <p className="muted">Выберите подарок и получателя. Подарок можно улучшить: он получит уникальный вид и его можно будет продать.</p>
      {loadError && <p className="msg-error">{loadError}</p>}
      <div className="gift-grid big">
        {models.map((m) => {
          const out = m.total_supply !== null && m.minted >= m.total_supply
          return (
            <button key={m.id} className="gift-card" disabled={out} onClick={() => setPick(m.id)}>
              <GiftArt model={m.id} size={96} />
              <b>{m.name}</b>
              <span className="muted">{out ? 'Распродан' : <Stars n={m.price_stars} />}</span>
              {m.total_supply !== null && <span className="gift-limited">{out ? 'лимит исчерпан' : `осталось ${stars(m.total_supply - m.minted)} из ${stars(m.total_supply)}`}</span>}
            </button>
          )
        })}
      </div>
      {pick && <SendGiftDialog initialModel={pick} onClose={() => setPick(null)} />}
    </>
  )
}

function Lots() {
  const [lots, setLots] = useState<Gift[] | null>(null)
  const [open, setOpen] = useState<Gift | null>(null)
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('gift_list', { _where_owner: null, _only_listed: true, _model: null, _limit: 100 })
    setLots(((data ?? []) as Record<string, unknown>[]).map(normalizeGift).filter((g) => g.listed_price !== null))
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  if (!lots) return <div className="skeleton" style={{ height: 120 }} />
  return (
    <>
      {lots.length === 0 && <p className="muted">Пока никто ничего не продаёт. Улучшите подарок и выставьте его первым.</p>}
      <div className="gift-grid big">
        {lots.map((g) => (
          <button key={g.id} className="gift-card" onClick={() => setOpen(g)}>
            <GiftArt model={g.model_id} backdrop={g.backdrop} pattern={g.pattern} variant={g.variant} rarity={g.rarity} size={96} />
            <b>
              {g.model_name} #{g.serial}
            </b>
            <span className="price-tag"><Stars n={g.listed_price ?? 0} /></span>
          </button>
        ))}
      </div>
      {open && <GiftDialog gift={open} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </>
  )
}

function Numbers() {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [mineOnly, setMineOnly] = useState(false)
  const [rows, setRows] = useState<NumberRow[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [priceFor, setPriceFor] = useState<string | null>(null)
  const [price, setPrice] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('number_market', { _q: q || null, _only_mine: mineOnly })
    setRows(((data ?? []) as NumberRow[]).map((r) => ({ ...r, price: r.price === null ? null : Number(r.price) })))
  }, [q, mineOnly])
  useEffect(() => {
    const t = setTimeout(() => void load(), 200)
    return () => clearTimeout(t)
  }, [load])

  async function act(num: string, fn: () => PromiseLike<{ error: { message?: string } | null }>, okText?: string) {
    setBusy(num)
    setError('')
    const { error: e } = await fn()
    setBusy('')
    if (e) setError(errText(e))
    else if (okText) toast.show(okText)
    setPriceFor(null)
    await load()
  }

  return (
    <>
      <p className="muted">Короткие номера для профиля. Купленный номер можно показать в профиле или перепродать (комиссия от 6% до 12%, чем выше ваш уровень в рейтинге, тем ниже).</p>
      <div className="row-2">
        <input className="field" inputMode="numeric" placeholder="Поиск по началу номера" value={q} onChange={(e) => setQ(e.target.value.replace(/\D/g, ''))} />
        <label className="check" style={{ whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
          <span>Мои</span>
        </label>
      </div>
      {error && <p className="msg-error">{error}</p>}
      {rows?.length === 0 && <p className="muted">Ничего не найдено.</p>}
      <ul className="number-list">
        {rows?.map((r) => (
          <li key={r.num} className="glass number-row">
            <span className="number-num">#{r.num}</span>
            <span className="muted ellipsis">{r.mine ? (r.price ? 'на продаже' : r.active ? 'в профиле' : 'ваш') : r.from_cardinal ? 'от Cardinal' : r.owner_name}</span>
            <span className="grow" />
            {r.mine ? (
              priceFor === r.num ? (
                <>
                  <input className="field price-input" inputMode="numeric" placeholder="цена" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))} />
                  <button className="btn btn-primary" disabled={busy === r.num} onClick={() => void act(r.num, () => supabase.rpc('number_set_price', { _num: r.num, _price: Number(price) }), 'Номер выставлен на продажу')}>
                    OK
                  </button>
                </>
              ) : r.price ? (
                <>
                  <b><Stars n={r.price} /></b>
                  <button className="btn" onClick={() => void act(r.num, () => supabase.rpc('number_set_price', { _num: r.num, _price: null }), 'Снято с продажи')}>
                    Снять
                  </button>
                </>
              ) : (
                <>
                  <button className="btn" onClick={() => void act(r.num, () => supabase.rpc('number_set_active', { _num: r.active ? null : r.num }), r.active ? 'Номер убран из профиля' : 'Номер показан в профиле')}>
                    {r.active ? 'Убрать из профиля' : 'В профиль'}
                  </button>
                  <button className="btn" onClick={() => { setPriceFor(r.num); setPrice('') }}>
                    Продать
                  </button>
                </>
              )
            ) : (
              r.price !== null && (
                <button className="btn btn-primary" disabled={busy === r.num} aria-busy={busy === r.num} onClick={() => void act(r.num, () => supabase.rpc('number_buy', { _num: r.num, _max_price: r.price }), 'Номер куплен')}>
                  <Stars n={r.price} />
                </button>
              )
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

const TOPS: Array<['collection' | 'generous' | 'rare' | 'rating', string, string]> = [
  ['collection', 'Коллекции', 'Суммарная стоимость подарков'],
  ['rare', 'Редкости', 'Очки за редкие улучшенные подарки'],
  ['generous', 'Щедрые', 'Сколько звёзд потрачено на подарки'],
  ['rating', 'Уровень', 'Очки рейтинга: растут за подарки, падают, если их перепродали'],
]

function Top() {
  const { profile } = useAuth()
  const [kind, setKind] = useState<'collection' | 'generous' | 'rare' | 'rating'>('collection')
  const [rows, setRows] = useState<LeaderRow[] | null>(null)
  const [hidden, setHidden] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!profile) return
    void supabase.from('profiles').select('hide_from_leaderboard').eq('id', profile.id).maybeSingle().then(({ data }) => {
      if (data) setHidden(Boolean((data as { hide_from_leaderboard: boolean }).hide_from_leaderboard))
    })
  }, [profile])

  useEffect(() => {
    setRows(null)
    void supabase.rpc('leaderboard', { _kind: kind }).then(({ data, error: e }) => {
      if (e) setError(errText(e))
      setRows(((data ?? []) as LeaderRow[]).map((r) => ({ ...r, rank: Number(r.rank), score: Number(r.score) })))
    })
  }, [kind, hidden])

  async function toggle() {
    const next = !hidden
    const { error: e } = await supabase.rpc('set_leaderboard_hidden', { _hidden: next })
    if (e) setError(errText(e))
    else setHidden(next)
  }

  const desc = TOPS.find((t) => t[0] === kind)?.[2]
  return (
    <>
      <div className="seg">
        {TOPS.map(([k, label]) => (
          <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
            {label}
          </button>
        ))}
      </div>
      <p className="muted">{desc}. Баланс кошельков в рейтинге не показывается.</p>
      {error && <p className="msg-error">{error}</p>}
      {rows === null && <div className="skeleton" style={{ height: 120 }} />}
      {rows?.length === 0 && <p className="muted">Рейтинг пока пуст.</p>}
      <ol className="top-list">
        {rows?.map((r) => (
          <li key={r.user_id} className={`glass top-row${r.me ? ' me' : ''}`}>
            <span className={`top-rank r${r.rank <= 3 ? r.rank : 0}`}>{r.rank}</span>
            <Avatar name={r.display_name} seed={r.user_id} url={r.avatar_url} />
            <span className="ellipsis">
              <b>{r.display_name}</b> <Badges userId={r.user_id} verified={r.is_verified} />
              <span className="muted"> @{r.username}</span>
            </span>
            <span className="grow" />
            <b>{stars(r.score)}</b>
          </li>
        ))}
      </ol>
      <label className="check">
        <input type="checkbox" checked={hidden} onChange={() => void toggle()} />
        <span>Скрыть меня из рейтинга</span>
      </label>
    </>
  )
}
