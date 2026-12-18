import { useState } from 'react'
import { fmtTime, usePlayer } from '../lib/music'
import { useToast } from '../lib/toast'
import { Icon } from './Icon'
import { Overlay } from './Overlay'
import { TrackCover } from './TrackRow'

/** Нижняя полоса плеера; нажатие открывает большой плеер с текстом песни */
export function MiniPlayer() {
  const pl = usePlayer()
  const toast = useToast()
  const [full, setFull] = useState(false)
  const raw = pl.current
  if (!raw) return null
  const t = pl.view(raw)
  const pct = pl.duration > 0 ? Math.min(100, (pl.position / pl.duration) * 100) : 0
  return (
    <>
      <div className="mini-player glass-strong no-swipe">
        <button type="button" className="mini-info" onClick={() => setFull(true)} aria-label="Открыть плеер">
          <TrackCover track={t} size={38} />
          <span className="track-text">
            <b>{t.title}</b>
            <span className="muted small">{t.artist}</span>
          </span>
        </button>
        <button type="button" className="icon-btn" onClick={pl.prev} aria-label="Предыдущий">
          <Icon name="prev" />
        </button>
        <button type="button" className="icon-btn play-btn" onClick={pl.toggle} aria-label={pl.playing ? 'Пауза' : 'Играть'}>
          {pl.playing ? <Icon name="pause" size={22} filled /> : <Icon name="play" size={22} filled />}
        </button>
        <button type="button" className="icon-btn" onClick={pl.next} aria-label="Следующий">
          <Icon name="next" />
        </button>
        <button type="button" className="icon-btn" onClick={pl.stop} aria-label="Закрыть плеер">
          <Icon name="close" />
        </button>
        <span className="mini-progress" style={{ width: `${pct}%` }} />
      </div>
      {full && (
        <Overlay onClose={() => setFull(false)}>
          <div className="glass-strong modal full-player" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <span className="muted small">Th music</span>
              <button className="icon-btn" onClick={() => setFull(false)} aria-label="Закрыть">
                <Icon name="close" />
              </button>
            </div>
            <div className="full-cover">
              <TrackCover track={t} size={160} />
            </div>
            <div className="center">
              <h2 style={{ margin: 0 }}>{t.title}</h2>
              <span className="muted">{t.artist}</span>
            </div>
            <input
              type="range"
              className="seek"
              min={0}
              max={Math.max(1, Math.floor(pl.duration))}
              value={Math.floor(pl.position)}
              onChange={(e) => pl.seek(Number(e.target.value))}
              aria-label="Перемотка"
            />
            <div className="row-between muted small">
              <span>{fmtTime(pl.position)}</span>
              <span>{fmtTime(pl.duration)}</span>
            </div>
            <div className="full-controls">
              <button type="button" className="icon-btn" onClick={pl.prev} aria-label="Предыдущий">
                <Icon name="prev" size={26} />
              </button>
              <button type="button" className="btn btn-primary play-big" onClick={pl.toggle} aria-label={pl.playing ? 'Пауза' : 'Играть'}>
                {pl.playing ? <Icon name="pause" size={28} filled /> : <Icon name="play" size={28} filled />}
              </button>
              <button type="button" className="icon-btn" onClick={pl.next} aria-label="Следующий">
                <Icon name="next" size={26} />
              </button>
              <button
                type="button"
                className={`icon-btn heart${t.liked ? ' on' : ''}`}
                aria-pressed={t.liked}
                aria-label="В любимое"
                onClick={() => void pl.like(t).then((e) => e && toast.show(e, 'error'))}
              >
                <Icon name="heart" size={24} filled={t.liked} />
              </button>
            </div>
            {t.description && <p className="muted small" style={{ margin: 0 }}>{t.description}</p>}
            {t.lyrics ? <pre className="lyrics">{t.lyrics}</pre> : <p className="muted small center">Текст песни не добавлен</p>}
          </div>
        </Overlay>
      )}
    </>
  )
}
