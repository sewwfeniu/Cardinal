import { useState } from 'react'
import { stickerSrc } from './MessageContent'

// Эмодзи рисует система пользователя (на iPhone и Mac это привычный iOS-стиль).
const EMOJI: Array<[string, string[]]> = [
  ['😀', ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🙂', '🙃', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😋', '😛', '😜', '🤪', '😝', '🤗', '🤭', '🤫', '🤔', '🤐', '😐', '😑', '😶', '😏', '😒', '🙄', '😬', '😮‍💨', '🤥', '😌', '😔', '😪', '😴', '😷', '🤒', '🤕', '🤢', '🤮', '🥵', '🥶', '🥴', '😵', '🤯', '🤠', '🥳', '😎', '🤓', '🧐', '😕', '😟', '🙁', '😮', '😯', '😲', '😳', '🥺', '😦', '😧', '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓', '😩', '😫', '🥱', '😤', '😡', '😠', '🤬']],
  ['👍', ['👍', '👎', '👌', '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇', '☝️', '✋', '🤚', '🖐', '🖖', '👋', '🤝', '🙏', '💪', '👏', '🙌', '👐', '🤲', '✍️', '💅', '🤳', '👀', '🧠', '👂', '👃']],
  ['❤️', ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💯', '💢', '💥', '💫', '💦', '💨', '🔥', '✨', '⭐', '🌟', '⚡', '🎉', '🎊', '🎁', '🏆', '🥇']],
  ['🐶', ['🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦄', '🐝', '🦋', '🌸', '🌹', '🌻', '🌲', '🍀', '🌍', '🌙', '☀️', '☁️', '🌈', '❄️']],
  ['🍕', ['🍎', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🍒', '🍑', '🥭', '🍍', '🥝', '🍅', '🥑', '🌶', '🥐', '🍞', '🧀', '🍳', '🥞', '🍔', '🍟', '🍕', '🌭', '🌮', '🍣', '🍜', '🍰', '🍩', '🍪', '🍫', '🍿', '☕', '🍵', '🍺', '🍷', '🥂']],
  ['⚽', ['⚽', '🏀', '🏈', '⚾', '🎾', '🏐', '🎱', '🏓', '🥊', '🎮', '🎯', '🎲', '🎸', '🎹', '🎧', '🎤', '🎬', '📷', '📱', '💻', '⌚', '💡', '📚', '✏️', '🚗', '✈️', '🚀', '🏠', '💰', '💎']],
]

interface Props {
  onEmoji: (e: string) => void
  onSticker: (id: string) => void
  stickers: Array<{ id: string; emoji: string }>
}

export function EmojiPanel({ onEmoji, onSticker, stickers }: Props) {
  const [tab, setTab] = useState<'emoji' | 'stickers'>('emoji')
  const [cat, setCat] = useState(0)
  return (
    <div className="emoji-panel glass-strong" onClick={(e) => e.stopPropagation()}>
      <div className="seg4 glass" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <button className={tab === 'emoji' ? 'on' : ''} onClick={() => setTab('emoji')}>
          Эмодзи
        </button>
        <button className={tab === 'stickers' ? 'on' : ''} onClick={() => setTab('stickers')}>
          Стикеры
        </button>
      </div>
      {tab === 'emoji' ? (
        <>
          <div className="emoji-cats">
            {EMOJI.map(([icon], i) => (
              <button key={icon} className={cat === i ? 'on' : ''} onClick={() => setCat(i)}>
                {icon}
              </button>
            ))}
          </div>
          <div className="emoji-grid">
            {EMOJI[cat][1].map((e) => (
              <button key={e} onClick={() => onEmoji(e)}>
                {e}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="sticker-grid">
          {stickers.length === 0 && <p className="muted">Стикеры не загрузились</p>}
          {stickers.map((s) => (
            <button key={s.id} onClick={() => onSticker(s.id)} aria-label={s.emoji}>
              <img src={stickerSrc(s.id)} alt={s.emoji} loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
