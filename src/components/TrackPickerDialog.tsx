import { useEffect, useState } from 'react'
import { errText } from '../lib/api'
import type { Track } from '../lib/music'
import { supabase } from '../lib/supabase'
import { Icon } from './Icon'
import { Overlay } from './Overlay'
import { TrackCover } from './TrackRow'

/** Выбор трека (любимое и свои) для поста */
export function TrackPickerDialog({ onPick, onClose }: { onPick: (t: Track) => void; onClose: () => void }) {
  const [list, setList] = useState<Track[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    void (async () => {
      const [liked, mine] = await Promise.all([supabase.rpc('music_liked'), supabase.rpc('music_mine')])
      const err = liked.error ?? mine.error
      if (err) setError(errText(err))
      const seen = new Set<string>()
      setList([...((mine.data ?? []) as Track[]), ...((liked.data ?? []) as Track[])].filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true))))
    })()
  }, [])
  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Музыка в пост</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Трек из любимого или ваш. Личный трек станет доступен всем, кто увидит пост.
        </p>
        {error && <p className="msg-error">{error}</p>}
        {list === null ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : list.length === 0 ? (
          <p className="muted center">Пока нет треков: загрузите свой или добавьте в любимое в разделе «Музыка»</p>
        ) : (
          <div className="track-list edit-list">
            {list.map((t) => (
              <button key={t.id} type="button" className="edit-track pick-track" onClick={() => onPick(t)}>
                <TrackCover track={t} size={38} />
                <span className="track-text">
                  <b>{t.title}</b>
                  <span className="muted small">{t.artist}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Overlay>
  )
}
