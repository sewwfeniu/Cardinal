import { useCallback, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { errText } from '../lib/api'
import { mediaUrl, normalizePost, num, postLink, timeAgo, type MediaItem, type Post, type PollData } from '../lib/feed'
import { useNav } from '../lib/nav'
import { useOutsideClose } from '../lib/useOutsideClose'
import { supabase } from '../lib/supabase'
import { Avatar } from './Avatar'
import { ReportDialog } from './ReportDialog'
import { Badges } from './VerifiedBadge'
import { Icon } from './Icon'
import { TrackRow } from './TrackRow'
import { usePostTrack } from '../lib/postTracks'

interface Props {
  post: Post
  onChange: (p: Post) => void
  onRemoved: (id: number) => void
  onOpenComments?: (p: Post) => void
  onRepost?: (p: Post) => void
  onAdultConfirmed?: () => void
  /** внутри встроенной карточки репоста */
  compact?: boolean
}

export function MediaGrid({ media }: { media: MediaItem[] }) {
  if (media.length === 0) return null
  return (
    <div className={`media-grid n${Math.min(media.length, 4)}`}>
      {media.map((m) =>
        m.kind === 'image' ? (
          <a key={m.id} href={mediaUrl(m.path)} target="_blank" rel="noreferrer">
            <img src={mediaUrl(m.path)} alt="" loading="lazy" />
          </a>
        ) : (
          <video key={m.id} src={mediaUrl(m.path)} controls preload="metadata" playsInline />
        ),
      )}
    </div>
  )
}

function Poll({ postId, poll, onUpdated }: { postId: number; poll: PollData; onUpdated: () => void }) {
  const [sel, setSel] = useState<number[]>(poll.my_votes.map(num))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const voted = poll.my_votes.length > 0
  const showResults = voted || poll.closed
  const total = poll.options.reduce((s, o) => s + num(o.votes), 0)

  async function send(ids: number[]) {
    setBusy(true)
    setErr('')
    const { error } = await supabase.rpc('vote_poll', { _post: postId, _options: ids })
    setBusy(false)
    if (error) setErr(errText(error, 'Не удалось проголосовать'))
    else onUpdated()
  }

  function pick(id: number) {
    if (poll.closed || busy) return
    if (poll.multiple) setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id])
    else void send([id])
  }

  return (
    <div className="poll">
      <div className="poll-q">{poll.question}</div>
      {poll.options.map((o) => {
        const pct = total ? Math.round((num(o.votes) / total) * 100) : 0
        const mine = poll.my_votes.map(num).includes(num(o.id))
        return (
          <button key={o.id} className={`poll-opt${mine ? ' mine' : ''}${poll.multiple && sel.includes(num(o.id)) ? ' sel' : ''}`} onClick={() => pick(num(o.id))} disabled={poll.closed}>
            {showResults && <span className="poll-bar" style={{ width: `${pct}%` }} />}
            <span className="poll-text">{o.text}</span>
            {showResults && <span className="poll-pct">{pct}%</span>}
          </button>
        )
      })}
      <div className="poll-foot muted">
        {poll.total_voters} голос. · {poll.multiple ? 'несколько ответов' : 'один ответ'}
        {poll.closed ? ' · завершён' : ''}
        {poll.multiple && !poll.closed && (
          <button className="link-btn" disabled={busy} onClick={() => void send(sel)}>
            {voted ? 'Изменить голос' : 'Голосовать'}
          </button>
        )}
        {!poll.multiple && voted && !poll.closed && (
          <button className="link-btn" disabled={busy} onClick={() => void send([])}>
            Отозвать
          </button>
        )}
      </div>
      {err && <p className="msg-error">{err}</p>}
    </div>
  )
}

export function PostCard({ post, onChange, onRemoved, onOpenComments, onRepost, onAdultConfirmed, compact }: Props) {
  const { profile } = useAuth()
  const nav = useNav()
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const closeMenu = useCallback(() => setMenu(false), [])
  useOutsideClose(menuRef, menu, closeMenu)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(post.body)
  const [report, setReport] = useState(false)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const mine = profile?.id === post.author_id

  function flash(t: string) {
    setMsg(t)
    setTimeout(() => setMsg(''), 2500)
  }

  async function refreshSelf() {
    const { data } = await supabase.rpc('feed_posts', { _post: post.id })
    const row = (data as Record<string, unknown>[] | null)?.[0]
    if (row) onChange(normalizePost(row))
  }

  async function like() {
    const was = post
    onChange({ ...post, liked: !post.liked, like_count: post.like_count + (post.liked ? -1 : 1) })
    const { data, error } = await supabase.rpc('toggle_post_like', { _post: post.id })
    if (error) {
      onChange(was)
      flash(errText(error))
      return
    }
    const r = (data as Array<{ liked: boolean; like_count: number }>)[0]
    if (r) onChange({ ...post, liked: r.liked, like_count: num(r.like_count) })
  }

  async function copyLink() {
    setMenu(false)
    try {
      await navigator.clipboard.writeText(postLink(post.id))
      flash('Ссылка скопирована')
    } catch {
      flash(postLink(post.id))
    }
  }

  async function saveEdit() {
    setBusy(true)
    const { error } = await supabase.rpc('edit_post', { _id: post.id, _body: text })
    setBusy(false)
    if (error) return flash(errText(error))
    setEditing(false)
    await refreshSelf()
  }

  async function remove() {
    setMenu(false)
    if (!window.confirm('Удалить публикацию? Это действие нельзя отменить.')) return
    const { error } = await supabase.rpc('delete_post', { _id: post.id })
    if (error) flash(errText(error))
    else onRemoved(post.id)
  }

  async function confirmAdult() {
    if (!window.confirm('Подтвердите, что вам исполнилось 18 лет. Материалы 18+ могут содержать откровенный контент.')) return
    const { error } = await supabase.rpc('confirm_adult')
    if (error) flash(errText(error))
    else onAdultConfirmed?.()
  }

  const rp = post.repost

  return (
    <article className={`post${compact ? ' compact' : ''}`}>
      <header className="post-head">
        <button className="post-author" onClick={() => nav.openUser(post.author_id)}>
          <Avatar name={post.author_name} seed={post.author_id} url={post.author_avatar} small />
          <span className="post-names">
            <b>
              {post.author_name} <Badges userId={post.author_id} verified={post.author_verified} size={14} />
            </b>
            <span className="muted">
              @{post.author_username} · {timeAgo(post.created_at)}
              {post.edited_at ? ' · изм.' : ''}
            </span>
          </span>
        </button>
        {!compact && (
          <div className="post-menu-wrap" ref={menuRef}>
            <button className="icon-btn" aria-label="Меню" onClick={() => setMenu(!menu)}>
              <Icon name="more" />
            </button>
            {menu && (
              <div className="menu glass-strong" role="menu">
                <button onClick={() => void copyLink()}>Копировать ссылку</button>
                {mine && !post.locked && (
                  <button
                    onClick={() => {
                      setMenu(false)
                      setEditing(true)
                      setText(post.body)
                    }}
                  >
                    Редактировать
                  </button>
                )}
                {mine && (
                  <button className="danger" onClick={() => void remove()}>
                    Удалить
                  </button>
                )}
                {!mine && (
                  <button
                    onClick={() => {
                      setMenu(false)
                      setReport(true)
                    }}
                  >
                    Пожаловаться
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </header>

      {post.is_nsfw && <span className="chip-18">18+</span>}

      {post.locked ? (
        <div className="locked glass">
          <p>Материал 18+. Подтвердите возраст, чтобы посмотреть.</p>
          <button className="btn btn-primary" onClick={() => void confirmAdult()}>
            Мне есть 18 лет
          </button>
        </div>
      ) : editing ? (
        <div className="post-edit">
          <textarea className="field" rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row-2">
            <button className="btn" onClick={() => setEditing(false)}>
              Отмена
            </button>
            <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void saveEdit()}>
              Сохранить
            </button>
          </div>
        </div>
      ) : (
        <>
          {post.body && <p className="post-body">{post.body}</p>}
          <MediaGrid media={post.media} />
          <PostTrack postId={post.id} />
          {post.poll && <Poll postId={post.id} poll={post.poll} onUpdated={() => void refreshSelf()} />}
        </>
      )}

      {rp && (
        <div className="repost-box">
          {rp.deleted ? (
            <span className="muted">Оригинальная публикация недоступна</span>
          ) : (
            <>
              <button className="post-author" onClick={() => nav.openUser(rp.author_id!)}>
                <b>
                  {rp.author_name} <Badges userId={rp.author_id} verified={rp.author_verified} size={13} />
                </b>
                <span className="muted"> @{rp.author_username} · {timeAgo(rp.created_at!)}</span>
              </button>
              {rp.locked ? (
                <p className="muted">Материал 18+ скрыт до подтверждения возраста</p>
              ) : (
                <>
                  {rp.body && <p className="post-body">{rp.body}</p>}
                  <MediaGrid media={rp.media ?? []} />
                </>
              )}
              <button className="link-btn" onClick={() => nav.openPost(rp.id!)}>
                Открыть оригинал
              </button>
            </>
          )}
        </div>
      )}

      {!compact && (
        <footer className="post-actions">
          <button className={post.liked ? 'on' : ''} onClick={() => void like()} aria-label="Нравится">
            <Icon name="heart" size={18} filled={post.liked} className={`icon${post.liked ? ' pop' : ''}`} /> {post.like_count || ''}
          </button>
          <button onClick={() => onOpenComments?.(post)} aria-label="Комментарии">
            <Icon name="comment" size={18} /> {post.comment_count || ''}
          </button>
          {!mine && (
            <button className={post.reposted ? 'on' : ''} disabled={post.reposted} onClick={() => onRepost?.(post)} aria-label="Репост">
              <Icon name="repeat" size={18} /> {post.repost_count || ''}
            </button>
          )}
          {mine && <span className="muted act-count"><Icon name="repeat" size={18} /> {post.repost_count || 0}</span>}
        </footer>
      )}
      {msg && <p className="muted post-flash">{msg}</p>}
      {report && <ReportDialog type="post" targetId={String(post.id)} title="Пожаловаться на публикацию" onClose={() => setReport(false)} />}
    </article>
  )
}

function PostTrack({ postId }: { postId: number }) {
  const t = usePostTrack(postId)
  if (!t) return null
  return (
    <div className="post-track glass">
      <TrackRow track={t} queue={[t]} />
    </div>
  )
}
