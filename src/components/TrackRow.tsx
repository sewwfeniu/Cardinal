import { avatarGradient } from '../lib/format'
import { fmtTime, STATUS_LABEL, trackCoverUrl, usePlayer, type Track } from '../lib/music'
import { useToast } from '../lib/toast'
import { Icon } from './Icon'

interface Props {
  track: Track
  queue: Track[]
  /** дополнительные кнопки справа (удалить, в профиль, порядок) */
  actions?: React.ReactNode
  badge?: string
  /** пояснение под строкой (например, причина отказа) */
  extra?: string
}

export function TrackCover({ track, size = 44 }: { track: Track; size?: number }) {
  return (
    <span
      className="track-cover"
      style={{ width: size, height: size, background: trackCoverUrl(track) ? `center / cover url("${trackCoverUrl(track)}")` : avatarGradient(track.id) }}
      aria-hidden="true"
    >
      {!track.cover_path && <Icon name="music" size={Math.round(size * 0.46)} />}
    </span>
  )
}

export function TrackRow({ track, queue, actions, badge, extra }: Props) {
  const pl = usePlayer()
  const toast = useToast()
  const t = pl.view(track)
  const active = pl.current?.id === t.id
  return (
    <div className={`track-row${active ? ' active' : ''}${extra || actions ? ' has-extra' : ''}`}>
      <button type="button" className="track-main" onClick={() => (active ? pl.toggle() : pl.play(t, queue))} aria-label={`${active && pl.playing ? 'Пауза' : 'Играть'}: ${t.title}`}>
        <TrackCover track={t} />
        <span className="track-text">
          <b>{t.title}</b>
          <span className="muted small">
            {t.artist}
            {t.mine && t.status !== 'approved' ? ` · ${STATUS_LABEL[t.status]}` : ''}
            {badge ? ` · ${badge}` : ''}
          </span>
        </span>
        {active && pl.playing && <span className="eq" aria-hidden="true"><i /><i /><i /></span>}
        <span className="muted small track-time">{fmtTime(t.duration)}</span>
      </button>
      <button
        type="button"
        className={`icon-btn heart${t.liked ? ' on' : ''}`}
        aria-label={t.liked ? 'Убрать из любимого' : 'В любимое'}
        aria-pressed={t.liked}
        onClick={() => void pl.like(t).then((e) => e && toast.show(e, 'error'))}
      >
        <Icon name="heart" size={20} filled={t.liked} />
      </button>
      {actions && <div className="track-actions">{actions}</div>}
      {extra && <p className="track-extra msg-error">{extra}</p>}
    </div>
  )
}
