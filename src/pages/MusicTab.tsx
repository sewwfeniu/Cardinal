import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../components/Icon'
import { ReportDialog } from '../components/ReportDialog'
import { MusicUploadDialog } from '../components/MusicUploadDialog'
import { TrackRow } from '../components/TrackRow'
import { errText } from '../lib/api'
import { deleteTrack, type Track } from '../lib/music'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'

type Mode = 'wave' | 'search' | 'liked' | 'mine'
const MODES: Array<[Mode, string]> = [
  ['wave', 'Моя волна'],
  ['search', 'Поиск'],
  ['liked', 'Любимое'],
  ['mine', 'Мои'],
]

export function MusicTab() {
  const toast = useToast()
  const [mode, setMode] = useState<Mode>('wave')
  const [q, setQ] = useState('')
  const [list, setList] = useState<Track[] | null>(null)
  const [error, setError] = useState('')
  const [upload, setUpload] = useState(false)
  const [reporting, setReporting] = useState<Track | null>(null)
  const [editing, setEditing] = useState<Track | null>(null)

  const load = useCallback(async () => {
    setError('')
    const call =
      mode === 'wave' ? supabase.rpc('music_wave', { _limit: 30 }) : mode === 'liked' ? supabase.rpc('music_liked') : mode === 'mine' ? supabase.rpc('music_mine') : supabase.rpc('music_search', { _q: q, _limit: 40, _offset: 0 })
    const { data, error: e } = await call
    if (e) {
      setList([])
      return setError(errText(e, 'Не удалось загрузить музыку. Проверьте, что выполнена миграция 0014.'))
    }
    setList(((data ?? []) as Track[]).map((t) => ({ ...t, plays: Number(t.plays) })))
  }, [mode, q])

  useEffect(() => {
    setList(null)
    const id = setTimeout(() => void load(), mode === 'search' ? 300 : 0)
    return () => clearTimeout(id)
  }, [load, mode])

  async function remove(t: Track) {
    if (!window.confirm(`Удалить «${t.title}»? Трек исчезнет у всех.`)) return
    try {
      await deleteTrack(t)
      toast.show('Трек удалён')
      void load()
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Ошибка', 'error')
    }
  }

  async function act(t: Track, fn: 'music_submit' | 'music_withdraw') {
    const { error: e } = await supabase.rpc(fn, { _id: t.id })
    if (e) return toast.show(errText(e), 'error')
    toast.show(fn === 'music_submit' ? 'Отправлено на проверку' : 'Заявка отозвана')
    void load()
  }

  const empty: Record<Mode, string> = {
    wave: 'Пока нечего предложить. Добавьте треки в любимое или загрузите свой.',
    search: q ? 'Ничего не найдено' : 'Пока в каталоге нет треков. Загрузите первый!',
    liked: 'Здесь будут треки с сердечком',
    mine: 'Вы ещё ничего не загружали',
  }

  return (
    <div className="music-tab">
      <div className="tab-head">
        <h1>Th music</h1>
        <button className="btn btn-primary" onClick={() => setUpload(true)}>
          <Icon name="plus" size={18} /> Загрузить
        </button>
      </div>
      <div className="seg glass">
        {MODES.map(([m, label]) => (
          <button key={m} type="button" className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
            {label}
          </button>
        ))}
      </div>
      {mode === 'search' && <input className="field" type="search" placeholder="Название или исполнитель" value={q} onChange={(e) => setQ(e.target.value)} />}
      {error && <p className="msg-error">{error}</p>}
      <div className="track-list">
        {list === null ? (
          <div className="skeleton" style={{ height: 160 }} />
        ) : list.length === 0 ? (
          !error && <p className="muted center">{empty[mode]}</p>
        ) : (
          list.map((t) => (
            <TrackRow
              key={t.id}
              track={t}
              queue={list}
              actions={
                t.mine ? (
                  <>
                    {(t.status === 'private' || t.status === 'rejected') && (
                      <>
                        <button type="button" className="btn small-btn" onClick={() => void act(t, 'music_submit')}>
                          На выпуск
                        </button>
                        <button type="button" className="btn small-btn" onClick={() => setEditing(t)}>
                          Изменить
                        </button>
                      </>
                    )}
                    {t.status === 'pending' && (
                      <button type="button" className="btn small-btn" onClick={() => void act(t, 'music_withdraw')}>
                        Отозвать
                      </button>
                    )}
                    <button type="button" className="icon-btn" aria-label="Удалить трек" onClick={() => void remove(t)}>
                      <Icon name="trash" size={18} />
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn small-btn" onClick={() => setReporting(t)}>
                    Пожаловаться
                  </button>
                )
              }
              extra={t.mine && t.status === 'rejected' && t.reject_reason ? `Причина отказа: ${t.reject_reason}` : undefined}
            />
          ))
        )}
      </div>
      {reporting && <ReportDialog type="track" targetId={reporting.id} title="Пожаловаться на трек" onClose={() => setReporting(null)} />}
      {editing && <MusicUploadDialog edit={editing} onClose={() => setEditing(null)} onDone={() => void load()} />}
      {upload && <MusicUploadDialog onClose={() => setUpload(false)} onDone={() => void load()} />}
    </div>
  )
}
