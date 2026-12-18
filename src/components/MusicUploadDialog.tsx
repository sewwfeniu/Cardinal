import { useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { MAX_TRACK_BYTES, trackCoverUrl, updateTrack, uploadTrack, type Track } from '../lib/music'
import { Icon } from './Icon'
import { Overlay } from './Overlay'

/** Загрузка нового трека или правка данных своего (edit). Загруженный трек личный, на выпуск его отправляют отдельно. */
export function MusicUploadDialog({ onClose, onDone, edit }: { onClose: () => void; onDone: () => void; edit?: Track }) {
  const { session } = useAuth()
  const user = session?.user
  const input = useRef<HTMLInputElement>(null)
  const coverInput = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [cover, setCover] = useState<File | null>(null)
  const [title, setTitle] = useState(edit?.title ?? '')
  const [artist, setArtist] = useState(edit?.artist ?? '')
  const [description, setDescription] = useState(edit?.description ?? '')
  const [lyrics, setLyrics] = useState(edit?.lyrics ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const coverPreview = cover ? URL.createObjectURL(cover) : edit ? trackCoverUrl(edit) : null

  async function submit() {
    if (!user || (!edit && !file)) return
    if (!title.trim() || !artist.trim()) return setError('Укажите название и исполнителя')
    setBusy(true)
    setError('')
    try {
      const meta = { title, artist, description, lyrics }
      if (edit) await updateTrack(user.id, edit, meta, cover)
      else if (file) await uploadTrack(user.id, file, meta, cover)
      onDone()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal upload-modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>{edit ? 'Данные трека' : 'Загрузить трек'}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        {!edit && (
          <>
            <input ref={input} type="file" accept="audio/*" hidden onChange={(e) => {
              const f = e.target.files?.[0] ?? null
              setFile(f)
              if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, '').slice(0, 80))
            }} />
            <button type="button" className="btn" onClick={() => input.current?.click()}>
              <Icon name="music" /> {file ? file.name : 'Выбрать аудиофайл'}
            </button>
            <p className="muted small" style={{ margin: 0 }}>
              MP3, M4A, OGG, WAV до {MAX_TRACK_BYTES / 1024 / 1024} МБ. Загруженный трек сначала виден только вам. Чтобы он появился в каталоге, отправьте его на выпуск: администрация проверит и примет или отклонит. Загружайте только то, на что у вас есть права.
            </p>
          </>
        )}
        <input ref={coverInput} type="file" accept="image/*" hidden onChange={(e) => setCover(e.target.files?.[0] ?? null)} />
        <button type="button" className="cover-pick" onClick={() => coverInput.current?.click()}>
          <span className="cover-preview" style={coverPreview ? { background: `center / cover url("${coverPreview}")` } : undefined}>
            {!coverPreview && <Icon name="image" size={26} />}
          </span>
          <span>{coverPreview ? 'Сменить обложку' : 'Добавить обложку'}</span>
        </button>
        <input className="field" placeholder="Название" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
        <input className="field" placeholder="Автор / исполнитель" maxLength={80} value={artist} onChange={(e) => setArtist(e.target.value)} />
        <textarea className="field" placeholder="Описание (необязательно)" rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
        <textarea className="field" placeholder="Текст песни (необязательно)" rows={4} maxLength={5000} value={lyrics} onChange={(e) => setLyrics(e.target.value)} />
        {error && <p className="msg-error">{error}</p>}
        <button className="btn btn-primary" disabled={busy || (!edit && !file)} aria-busy={busy} onClick={() => void submit()}>
          {busy ? 'Сохраняем…' : edit ? 'Сохранить' : 'Загрузить'}
        </button>
      </div>
    </Overlay>
  )
}
