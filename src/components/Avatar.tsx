import { avatarGradient, initials } from '../lib/format'

interface Props {
  name: string
  seed: string
  url?: string | null
  small?: boolean
  /** официальный аккаунт Cardinal: фирменный значок вместо инициалов */
  system?: boolean
}

export function Avatar({ name, seed, url, small, system }: Props) {
  const cls = `avatar${small ? ' sm' : ''}${system ? ' avatar-system' : ''}`
  if (system) return <div className={cls}>C</div>
  return (
    <div className={cls} style={url ? undefined : { background: avatarGradient(seed) }}>
      {url ? <img src={url} alt="" /> : initials(name)}
    </div>
  )
}
