import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { errText } from '../lib/api'
import { normalizeComment, normalizePost, num, timeAgo, type CommentRow, type Post } from '../lib/feed'
import { useNav } from '../lib/nav'
import { supabase } from '../lib/supabase'
import { Avatar } from './Avatar'
import { PostCard } from './PostCard'
import { ReportDialog } from './ReportDialog'
import { Badges } from './VerifiedBadge'
import { Overlay } from './Overlay'
import { Icon } from './Icon'

interface Props {
  postId: number
  onClose: () => void
  onRepost?: (p: Post) => void
  onPostChanged?: (p: Post) => void
  onPostRemoved?: (id: number) => void
}

/** Публикация + комментарии (ответы в одну ветку) */
export function PostThread({ postId, onClose, onRepost, onPostChanged, onPostRemoved }: Props) {
  const { profile } = useAuth()
  const nav = useNav()
  const [post, setPost] = useState<Post | null>(null)
  const [missing, setMissing] = useState(false)
  const [comments, setComments] = useState<CommentRow[]>([])
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState<CommentRow | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reportId, setReportId] = useState<number | null>(null)

  const load = useCallback(async () => {
    const [p, c] = await Promise.all([
      supabase.rpc('feed_posts', { _post: postId }),
      supabase.rpc('post_comments', { _post: postId }),
    ])
    const row = (p.data as Record<string, unknown>[] | null)?.[0]
    if (row) setPost(normalizePost(row))
    else setMissing(true)
    setComments(((c.data ?? []) as Record<string, unknown>[]).map(normalizeComment))
  }, [postId])

  useEffect(() => {
    void load()
  }, [load])

  async function send() {
    if (!text.trim()) return
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('create_comment', { _post: postId, _body: text, _parent: replyTo?.id ?? null })
    setBusy(false)
    if (e) return setError(errText(e))
    setText('')
    setReplyTo(null)
    await load()
  }

  async function like(c: CommentRow) {
    const { data, error: e } = await supabase.rpc('toggle_comment_like', { _comment: c.id })
    if (e) return setError(errText(e))
    const r = (data as Array<{ liked: boolean; like_count: number }>)[0]
    setComments(comments.map((x) => (x.id === c.id ? { ...x, liked: r.liked, like_count: num(r.like_count) } : x)))
  }

  async function del(c: CommentRow) {
    if (!window.confirm('Удалить комментарий?')) return
    const { error: e } = await supabase.rpc('delete_comment', { _id: c.id })
    if (e) setError(errText(e))
    else await load()
  }

  const roots = comments.filter((c) => c.parent_id === null)
  const replies = (id: number) => comments.filter((c) => c.parent_id === id)

  function renderComment(c: CommentRow, nested: boolean) {
    const canDelete = profile && (c.author_id === profile.id || post?.author_id === profile.id)
    return (
      <div key={c.id} className={`comment${nested ? ' nested' : ''}`}>
        {c.deleted ? (
          <span className="muted">Комментарий удалён</span>
        ) : (
          <>
            <button className="post-author" onClick={() => nav.openUser(c.author_id)}>
              <Avatar name={c.author_name} seed={c.author_id} url={c.author_avatar} small />
              <span className="post-names">
                <b>
                  {c.author_name} <Badges userId={c.author_id} verified={c.author_verified} size={13} />
                </b>
                <span className="muted">
                  @{c.author_username} · {timeAgo(c.created_at)}
                </span>
              </span>
            </button>
            <p className="post-body">{c.body}</p>
            <div className="comment-actions">
              <button className={c.liked ? 'on' : ''} onClick={() => void like(c)}>
                <Icon name="heart" size={16} filled={c.liked} /> {c.like_count || ''}
              </button>
              <button onClick={() => setReplyTo(c.parent_id ? roots.find((r) => r.id === c.parent_id) ?? c : c)}>Ответить</button>
              {canDelete && <button onClick={() => void del(c)}>Удалить</button>}
              {profile?.id !== c.author_id && <button onClick={() => setReportId(c.id)}>Пожаловаться</button>}
            </div>
          </>
        )}
        {!nested && replies(c.id).map((r) => renderComment(r, true))}
      </div>
    )
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal thread" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Публикация</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        {missing && <p className="muted">Публикация удалена или недоступна.</p>}
        {!post && !missing && <div className="skeleton" style={{ height: 120 }} />}
        {post && (
          <PostCard
            post={post}
            onChange={(p) => {
              setPost(p)
              onPostChanged?.(p)
            }}
            onRemoved={(id) => {
              onPostRemoved?.(id)
              onClose()
            }}
            onRepost={onRepost}
            onAdultConfirmed={() => void load()}
          />
        )}
        {post && (
          <>
            <h3 className="sub-h">Комментарии · {post.comment_count}</h3>
            {roots.length === 0 && <p className="muted">Пока нет комментариев. Будьте первым.</p>}
            {roots.map((c) => renderComment(c, false))}
            {error && <p className="msg-error">{error}</p>}
            {replyTo && (
              <div className="muted row-between">
                Ответ для @{replyTo.author_username}
                <button className="link-btn" onClick={() => setReplyTo(null)}>
                  отмена
                </button>
              </div>
            )}
            <div className="comment-form">
              <input
                className="field"
                placeholder="Написать комментарий…"
                maxLength={1000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void send()}
              />
              <button className="btn btn-primary" disabled={busy || !text.trim()} aria-busy={busy} onClick={() => void send()}>
                Отправить
              </button>
            </div>
          </>
        )}
        {reportId !== null && <ReportDialog type="comment" targetId={String(reportId)} title="Пожаловаться на комментарий" onClose={() => setReportId(null)} />}
      </div>
    </Overlay>
  )
}
