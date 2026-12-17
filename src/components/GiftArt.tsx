import { BACKDROPS, giftSrc } from '../lib/gifts'

interface Props {
  model: string
  backdrop?: string | null
  pattern?: string | null
  variant?: string | null
  rarity?: string | null
  size?: number
  /** проиграть анимацию «раскрытия» (после улучшения) */
  reveal?: boolean
}

/** Картинка подарка: у улучшенных — уникальный фон и узор */
export function GiftArt({ model, backdrop, pattern, variant, rarity, size = 96, reveal }: Props) {
  const colors = backdrop ? BACKDROPS[backdrop] : undefined
  const style: React.CSSProperties = { width: size, height: size }
  if (colors) style.background = `linear-gradient(150deg, ${colors[0]}, ${colors[1]})`
  return (
    <div className={`gift-art${variant ? ` var-${variant}` : ''}${colors ? ` upgraded pat-${pattern ?? 'dots'} rar-${rarity ?? 'common'}` : ''}${reveal ? ' reveal' : ''}`} style={style}>
      <img src={giftSrc(model)} alt="" draggable={false} width={size * 0.72} height={size * 0.72} />
    </div>
  )
}
