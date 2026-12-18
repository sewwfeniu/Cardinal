import { useCallback, useEffect, useState } from 'react'
import { errText } from '../lib/api'
import type { Track } from '../lib/music'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { Icon } from './Icon'
import { Overlay } from './Overlay'
import { TrackRow } from './TrackRow'

/** Музыка в профиле: первый трек главный. Своя версия умеет добавлять, убирать и менять порядок. */
export function ProfileMusic({ userId, own }: { userId: string; own?: boolean }) {
  const [list, setList] = useState<Track[] | null>(null)
  const [edit, setEdit] = useState(false)
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('profile_music', { _uid: userId })
    setList(((data ?? []) as Track[]).map((t) => ({ ...t, plays: Number(t.plays) })))
  }, [userId])
  useEffect(() => {
    void load()
  }, [load])
  if (list === null || (list.length === 0 && !own)) return null
  return (
    <>
      <div className="row-between">
        <h3 className="sub-h">Музыка</h3>
        {own && (
          <button className="btn" onClick={() => setEdit(true)}>
            Изменить
          </button>
        )}
      </div>
      {list.length === 0 ? (
        <p className="muted small">Добавьте треки, первый станет главным</p>
      ) : (
        <div className="track-list">
          {list.map((t, i) => (
            <TrackRow key={t.id} track={t} queue={list} badge={i === 0 ? 'главный' : undefined} />
          ))}
        </div>
      )}
      {edit && <ProfileMusicEditor onClose={() => setEdit(false)} onSaved={() => void load()} />}
    </>
  )
}

function ProfileMusicEditor({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [sel, setSel] = useState<Track[] | null>(null)
  const [pool, setPool] = useState<Track[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void (async () => {
      const me = (await supabase.auth.getUser()).data.user
      const [cur, liked, mine] = await Promise.all([me ? supabase.rpc('profile_music', { _uid: me.id }) : Promise.resolve({ data: [] }), supabase.rpc('music_liked'), supabase.rpc('music_mine')])
      setSel((cur.data ?? []) as Track[])
      const seen = new Set<string>()
      setPool(([...((liked.data ?? []) as Track[]), ...((mine.data ?? []) as Track[])]).filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true))))
    })()
  }, [])

  const move = (i: number, d: -1 | 1) =>
    setSel((l) => {
      if (!l) return l
      const n = [...l]
      const j = i + d
      if (j < 0 || j >= n.length) return l
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })

  async function save() {
    if (!sel) return
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('profile_music_set', { _ids: sel.map((t) => t.id) })
    setBusy(false)
    if (e) return setError(errText(e))
    toast.show('Музыка в профиле обновлена')
    onSaved()
    onClose()
  }
  const free = pool.filter((t) => !sel?.some((s) => s.id === t.id))
  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal wide" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Музыка в профиле</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          До 10 треков. Первый главный. Добавлять можно любимое и свои загрузки.
        </p>
        {sel === null ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : (
          <div className="track-list edit-list">
            {sel.length === 0 && <p className="muted small">Пока пусто</p>}
            {sel.map((t, i) => (
              <div key={t.id} className="edit-track">
                <span className="edit-num">{i + 1}</span>
                <span className="track-text">
                  <b>{t.title}</b>
                  <span className="muted small">{t.artist}</span>
                </span>
                <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Выше">
                  <Icon name="up" size={18} />
                </button>
                <button className="icon-btn" disabled={i === sel.length - 1} onClick={() => move(i, 1)} aria-label="Ниже">
                  <Icon name="down" size={18} />
                </button>
                <button className="icon-btn" onClick={() => setSel(sel.filter((s) => s.id !== t.id))} aria-label="Убрать">
                  <Icon name="close" size={18} />
                </button>
              </div>
            ))}
          </div>
        )}
        {sel && sel.length < 10 && free.length > 0 && (
          <>
            <h3 className="sub-h">Добавить</h3>
            <div className="track-list edit-list">
              {free.map((t) => (
                <div key={t.id} className="edit-track">
                  <span className="track-text">
                    <b>{t.title}</b>
                    <span className="muted small">{t.artist}</span>
                  </span>
                  <button className="btn" onClick={() => setSel([...sel, t])}>
                    Добавить
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        {error && <p className="msg-error">{error}</p>}
        <button className="btn btn-primary" disabled={busy || sel === null} aria-busy={busy} onClick={() => void save()}>
          Сохранить
        </button>
      </div>
    </Overlay>
  )
}
