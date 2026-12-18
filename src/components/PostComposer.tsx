import { forgetPostTrack } from '../lib/postTracks'
import type { Track } from '../lib/music'
import { TrackPickerDialog } from './TrackPickerDialog'
import { useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { errText } from '../lib/api'
import { uploadMedia, type Post, normalizePost, type UploadedMedia } from '../lib/feed'
import { supabase } from '../lib/supabase'
import { Icon } from './Icon'

interface Props {
  onCreated: (p: Post) => void
  /** репост: показываем, что именно репостим */
  repostOf?: Post | null
  onCancelRepost?: () => void
}

interface Pending {
  key: string
  file: File
  preview: string
  kind: 'image' | 'video'
}

export function PostComposer({ onCreated, repostOf, onCancelRepost }: Props) {
  const { profile } = useAuth()
  const [body, setBody] = useState('')
  const [nsfw, setNsfw] = useState(false)
  const [track, setTrack] = useState<Track | null>(null)
  const [picker, setPicker] = useState(false)
  const [files, setFiles] = useState<Pending[]>([])
  const [poll, setPoll] = useState<{ q: string; opts: string[]; multiple: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // один и тот же client_id при повторной попытке — сервер не создаст дубль
  const clientId = useRef(crypto.randomUUID())
  const uploaded = useRef<Map<string, UploadedMedia>>(new Map())
  const fileInput = useRef<HTMLInputElement>(null)

  function addFiles(list: FileList | null) {
    if (!list) return
    const next = [...files]
    for (const f of Array.from(list)) {
      const kind = f.type.startsWith('video/') ? 'video' : f.type.startsWith('image/') ? 'image' : null
      if (!kind) continue
      if (next.length >= 10) break
      next.push({ key: crypto.randomUUID(), file: f, preview: URL.createObjectURL(f), kind })
    }
    setFiles(next)
    setPoll(null)
    if (fileInput.current) fileInput.current.value = ''
  }

  function removeFile(key: string) {
    setFiles(files.filter((f) => f.key !== key))
    uploaded.current.delete(key)
  }

  const pollOk = !poll || (poll.q.trim().length > 0 && poll.opts.filter((o) => o.trim()).length >= 2)
  const hasContent = body.trim().length > 0 || files.length > 0 || !!poll || !!repostOf
  const canSend = hasContent && pollOk && !busy

  async function submit() {
    if (!profile) return
    setBusy(true)
    setError('')
    try {
      const media: UploadedMedia[] = []
      for (const f of files) {
        let u = uploaded.current.get(f.key)
        if (!u) {
          u = await uploadMedia(profile.id, f.file)
          uploaded.current.set(f.key, u)
        }
        media.push(u)
      }
      const { data: id, error: e } = await supabase.rpc('create_post', {
        _body: body,
        _nsfw: nsfw,
        _media: media,
        _poll: poll
          ? { question: poll.q.trim(), options: poll.opts.map((o) => o.trim()).filter(Boolean), multiple: poll.multiple }
          : null,
        _repost_of: repostOf?.id ?? null,
        _client_id: clientId.current,
      })
      if (e) throw e
      if (track) {
        const { error: te } = await supabase.rpc('post_attach_track', { _post: id, _track: track.id })
        if (te) throw te
        forgetPostTrack(Number(id))
      }
      const { data } = await supabase.rpc('feed_posts', { _post: id })
      const row = (data as Record<string, unknown>[] | null)?.[0]
      if (row) onCreated(normalizePost(row))
      setBody('')
      setNsfw(false)
      setFiles([])
      setPoll(null)
      setTrack(null)
      uploaded.current.clear()
      clientId.current = crypto.randomUUID()
      onCancelRepost?.()
    } catch (e) {
      const err = e as { message?: string }
      setError(err.message === 'video_too_big' ? errText(err) : errText(err, 'Не удалось опубликовать. Попробуйте ещё раз — повтор безопасен.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="composer-card glass">
      {repostOf && (
        <div className="repost-box">
          <div className="row-between">
            <span className="muted">Репост @{repostOf.author_username}</span>
            <button className="link-btn" onClick={onCancelRepost}>
              Отмена
            </button>
          </div>
          <p className="post-body clamp">{repostOf.locked ? 'Материал 18+' : repostOf.body}</p>
        </div>
      )}
      <textarea
        className="field"
        rows={repostOf ? 2 : 3}
        maxLength={4000}
        placeholder={repostOf ? 'Добавьте комментарий (необязательно)' : 'Что нового?'}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {files.length > 0 && (
        <div className="thumbs">
          {files.map((f) => (
            <div key={f.key} className="thumb">
              {f.kind === 'image' ? <img src={f.preview} alt="" /> : <video src={f.preview} muted />}
              <button aria-label="Убрать" onClick={() => removeFile(f.key)}>
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      {poll && (
        <div className="poll-builder">
          <input className="field" placeholder="Вопрос" maxLength={200} value={poll.q} onChange={(e) => setPoll({ ...poll, q: e.target.value })} />
          {poll.opts.map((o, i) => (
            <input
              key={i}
              className="field"
              placeholder={`Вариант ${i + 1}`}
              maxLength={100}
              value={o}
              onChange={(e) => setPoll({ ...poll, opts: poll.opts.map((x, j) => (j === i ? e.target.value : x)) })}
            />
          ))}
          <div className="row-between">
            {poll.opts.length < 10 && (
              <button className="link-btn" onClick={() => setPoll({ ...poll, opts: [...poll.opts, ''] })}>
                + вариант
              </button>
            )}
            <label className="check">
              <input type="checkbox" checked={poll.multiple} onChange={(e) => setPoll({ ...poll, multiple: e.target.checked })} />
              <span>Несколько ответов</span>
            </label>
            <button className="link-btn" onClick={() => setPoll(null)}>
              Убрать опрос
            </button>
          </div>
        </div>
      )}
      {track && (
        <div className="row-between composer-track">
          <span className="track-text">
            <b>{track.title}</b>
            <span className="muted small">{track.artist}</span>
          </span>
          <button className="link-btn" onClick={() => setTrack(null)}>
            Убрать
          </button>
        </div>
      )}
      {picker && <TrackPickerDialog onClose={() => setPicker(false)} onPick={(t) => { setTrack(t); setPicker(false) }} />}
      {error && <p className="msg-error">{error}</p>}
      <div className="composer-bar">
        <div className="composer-tools">
          {!repostOf && (
            <>
              <button className="icon-btn" title="Фото или видео" disabled={!!poll} onClick={() => fileInput.current?.click()}>
                <Icon name="image" />
              </button>
              <button className="icon-btn" title="Музыка" onClick={() => (track ? setTrack(null) : setPicker(true))}>
                <Icon name="music" />
              </button>
              <button className="icon-btn" title="Опрос" disabled={files.length > 0} onClick={() => setPoll(poll ? null : { q: '', opts: ['', ''], multiple: false })}>
                <Icon name="poll" />
              </button>
            </>
          )}
          <label className="check small">
            <input type="checkbox" checked={nsfw} onChange={(e) => setNsfw(e.target.checked)} />
            <span>18+</span>
          </label>
          <input ref={fileInput} type="file" accept="image/*,video/mp4,video/webm,video/quicktime" multiple hidden onChange={(e) => addFiles(e.target.files)} />
        </div>
        <button className="btn btn-primary" disabled={!canSend} onClick={() => void submit()}>
          {busy ? 'Публикуем…' : repostOf ? 'Репостнуть' : 'Опубликовать'}
        </button>
      </div>
    </div>
  )
}
