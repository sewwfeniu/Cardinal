import { Avatar } from './Avatar'
import { Crest, CrestIcon } from './Coin'
import { Badges } from './VerifiedBadge'

interface Props {
  user: { id: string; display_name: string; username: string; avatar_url: string | null; is_verified: boolean }
  design?: string | null
  /** баланс только у владельца */
  balance?: number
  compact?: boolean
  onClick?: () => void
  label?: string
}

/** Лицевая сторона виртуальной карты. Дизайн задаётся классом d-<id> */
export function CardFace({ user, design, balance, compact, onClick, label }: Props) {
  const cls = `vcard d-${design ?? 'cardinal'}${compact ? ' compact' : ''}${onClick ? ' tappable' : ''}`
  const body = (
    <>
      <div className="vcard-top">
        <span className="vcard-brand">
          <CrestIcon size={compact ? 20 : 26} /> Cardinal
        </span>
        {label ? <span className="vcard-label">{label}</span> : <span className="vcard-chip" aria-hidden />}
      </div>
      <div className="vcard-balance">
        {balance !== undefined ? <Crest n={balance} digits={3} size={compact ? 20 : 26} /> : <span className="vcard-hidden">•••• ••••</span>}
      </div>
      <div className="vcard-bottom">
        <Avatar name={user.display_name} seed={user.id} url={user.avatar_url} />
        <div className="vcard-name">
          <b className="ellipsis">
            {user.display_name} {user.is_verified && <Badges userId={user.id} verified size={15} />}
          </b>
          <span>@{user.username}</span>
        </div>
      </div>
    </>
  )
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-label="Открыть карту Cardinal">
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}
