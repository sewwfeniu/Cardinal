import { useBadge } from '../lib/badges'
import { avatarGradient, initials } from '../lib/format'

interface Props {
  name: string
  seed: string
  url?: string | null
  small?: boolean
  /** официальный аккаунт Cardinal: фирменный значок вместо инициалов */
  system?: boolean
  /** если передан id, вокруг аватара рисуется купленная рамка пользователя */
  userId?: string
}

export function Avatar({ name, seed, url, small, system, userId }: Props) {
  const badge = useBadge(userId)
  const cls = `avatar${small ? ' sm' : ''}${system ? ' avatar-system' : ''}`
  const inner = system ? (
    <div className={cls}>C</div>
  ) : (
    <div className={cls} style={url ? undefined : { background: avatarGradient(seed) }}>
      {url ? <img src={url} alt="" /> : initials(name)}
    </div>
  )
  const frame = badge?.frame
  if (!frame || system) return inner
  return <span className={`avatar-ringed ${frame}`}>{inner}</span>
}
