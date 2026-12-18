import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Overlay } from './Overlay'
import { Icon } from './Icon'

interface Rating {
  points: number
  level: number
  level_from: number
  next_level_at: number | null
}

export const LEVEL_NAME: Record<number, string> = {
  [-5]: 'Нарушитель доверия', [-4]: 'Нарушитель доверия', [-3]: 'Сомнительный', [-2]: 'Сомнительный', [-1]: 'Под наблюдением',
  0: 'Новичок', 1: 'Покупатель', 2: 'Клиент', 3: 'Постоянный клиент', 4: 'Коллекционер', 5: 'Ценитель', 6: 'Меценат', 7: 'Магнат', 8: 'Легенда',
}

/** Комиссия маркета для уровня (совпадает с market_fee_pct в базе) */
export function feeForLevel(l: number): number {
  return l < 0 ? 12 : l <= 1 ? 10 : l <= 3 ? 9 : l <= 5 ? 8 : l <= 7 ? 7 : 6
}

export function useRating(userId: string | undefined): Rating | null {
  const [r, setR] = useState<Rating | null>(null)
  useEffect(() => {
    if (!userId) return
    void supabase.rpc('user_rating', { _uid: userId }).then(({ data }) => {
      const row = (Array.isArray(data) ? data[0] : data) as Rating | undefined
      if (row) setR({ ...row, points: Number(row.points), level: Number(row.level), level_from: Number(row.level_from), next_level_at: row.next_level_at === null ? null : Number(row.next_level_at) })
    })
  }, [userId])
  return r
}

/** Уровень рейтинга: маленький значок для чужого профиля, подробная карточка для своего */
export function RatingCard({ userId, self }: { userId: string; self: boolean }) {
  const r = useRating(userId)
  if (!r) return null
  const name = LEVEL_NAME[r.level] ?? 'Новичок'
  const span = r.next_level_at === null ? 1 : r.next_level_at - r.level_from
  const pct = r.next_level_at === null ? 100 : Math.max(0, Math.min(100, ((r.points - r.level_from) / span) * 100))

  return (
    <div className="glass rating-card">
      <div className="row-between">
        <div>
          <div className="muted">Рейтинг</div>
          <div className="rating-title">
            <span className={`rating-lvl big${r.level < 0 ? ' neg' : ''}`}>{r.level}</span> {name}
          </div>
        </div>
        <b className="rating-points">{r.points.toLocaleString('ru-RU')}</b>
      </div>
      <div className="rating-bar" aria-hidden>
        <div style={{ width: `${pct}%` }} />
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {r.next_level_at === null ? 'Максимальный уровень.' : `До следующего уровня: ${(r.next_level_at - r.points).toLocaleString('ru-RU')}.`} {self ? `Комиссия маркета для вас: ${feeForLevel(r.level)}%.` : `Комиссия маркета у этого пользователя: ${feeForLevel(r.level)}%.`}
      </p>
      <details className="rating-help">
        <summary>Как растёт рейтинг</summary>
        <ul>
          <li><b>Только за траты.</b> Активность, сообщения, посты, подписчики и время в приложении рейтинг не меняют.</li>
          <li>+1 очко за каждые 200 звёзд: отправленные подарки, покупки на маркете, номера, дизайны карты, пополнение звёзд.</li>
          <li>Не больше 100 очков в сутки, чтобы рейтинг нельзя было накрутить.</li>
          <li>Если получатель продал или обменял ваш подарок, вы теряете втрое больше, чем получили. Один раз на подарок. Возврат платежа тоже снимает очки.</li>
          <li>Передача подарка не считается продажей и ничего не отнимает.</li>
          <li>Чем выше уровень, тем ниже комиссия маркета: от 10% (уровни 0 и 1) до 6% (уровень 8). Ниже нуля комиссия 12%.</li>
        </ul>
      </details>
    </div>
  )
}

/** Значок уровня рядом с именем: щит с цифрой. По нажатию открывается рейтинг */
export function RatingBadge({ userId, self }: { userId: string; self: boolean }) {
  const r = useRating(userId)
  const [open, setOpen] = useState(false)
  if (!r) return null
  // чужим не показываем нулевой уровень, чтобы не загромождать имя; свой виден всегда
  if (!self && r.level === 0) return null
  return (
    <>
      <button type="button" className={`rating-badge${r.level < 0 ? ' neg' : ''}`} onClick={() => setOpen(true)} aria-label={`Рейтинг, уровень ${r.level}`} title={LEVEL_NAME[r.level]}>
        <svg viewBox="0 0 24 24" width="20" height="22" aria-hidden>
          <path d="M12 2.5 20 5.500v6.200c0 4.600-3.300 8.200-8 9.800-4.700-1.600-8-5.200-8-9.800V5.500z" />
        </svg>
        <span>{r.level}</span>
      </button>
      {open && (
        <Overlay onClose={() => setOpen(false)}>
          <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h2>Рейтинг</h2>
              <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Закрыть">
                <Icon name="close" />
              </button>
            </div>
            <RatingCard userId={userId} self={self} />
          </div>
        </Overlay>
      )}
    </>
  )
}
