import { useCallback, useEffect, useRef, useState } from 'react'
import { PostCard } from '../components/PostCard'
import { PostComposer } from '../components/PostComposer'
import { PostThread } from '../components/PostThread'
import { UserProfileDialog } from '../components/UserProfileDialog'
import { errText } from '../lib/api'
import { normalizePost, type Post } from '../lib/feed'
import { NavContext, useNav } from '../lib/nav'
import { supabase } from '../lib/supabase'
import { Icon } from '../components/Icon'

type Scope = 'all' | 'following'
const PAGE = 20

interface Props {
  /** пост из ссылки /p/:id */
  initialPost: number | null
  onPostClosed: () => void
  onOpenChat: (chatId: string) => void
}

export function FeedTab({ initialPost, onPostClosed, onOpenChat }: Props) {
  const parentNav = useNav()
  const [scope, setScope] = useState<Scope>('all')
  const [posts, setPosts] = useState<Post[]>([])
  const [loading, setLoading] = useState(true)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const [openPost, setOpenPost] = useState<number | null>(initialPost)
  const [openUser, setOpenUser] = useState<string | null>(null)
  const [repostOf, setRepostOf] = useState<Post | null>(null)
  const seq = useRef(0)

  useEffect(() => {
    if (initialPost !== null) setOpenPost(initialPost)
  }, [initialPost])

  const load = useCallback(
    async (reset: boolean, before?: number) => {
      const my = ++seq.current
      setLoading(true)
      setError('')
      const { data, error: e } = await supabase.rpc('feed_posts', { _scope: scope, _before: reset ? null : before ?? null, _limit: PAGE })
      if (my !== seq.current) return
      setLoading(false)
      if (e) return setError(errText(e, 'Не удалось загрузить ленту'))
      const rows = ((data ?? []) as Record<string, unknown>[]).map(normalizePost)
      setDone(rows.length < PAGE)
      setPosts((prev) => (reset ? rows : [...prev, ...rows.filter((r) => !prev.some((p) => p.id === r.id))]))
    },
    [scope],
  )

  useEffect(() => {
    setPosts([])
    setDone(false)
    void load(true)
  }, [load])

  const replace = (np: Post) => setPosts((ps) => ps.map((p) => (p.id === np.id ? np : p)))
  const remove = (id: number) => setPosts((ps) => ps.filter((p) => p.id !== id))

  const nav = {
    openUser: (id: string) => setOpenUser(id),
    openPost: (id: number) => setOpenPost(id),
    openChat: (id: string) => {
      setOpenUser(null)
      onOpenChat(id)
    },
  }
  void parentNav

  function closePost() {
    setOpenPost(null)
    onPostClosed()
  }

  return (
    <NavContext.Provider value={nav}>
      <section className="glass tab-page feed">
        <header className="tab-head">
          <h1>Лента</h1>
          <div className="seg glass">
            <button className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>
              Для вас
            </button>
            <button className={scope === 'following' ? 'on' : ''} onClick={() => setScope('following')}>
              Подписки
            </button>
          </div>
          <button className="icon-btn" onClick={() => void load(true)} aria-label="Обновить" title="Обновить">
            <Icon name="refresh" />
          </button>
        </header>
        <div className="feed-scroll">
          <PostComposer onCreated={(p) => setPosts((ps) => [p, ...ps.filter((x) => x.id !== p.id)])} repostOf={repostOf} onCancelRepost={() => setRepostOf(null)} />
          {error && (
            <p className="msg-error">
              {error}{' '}
              <button className="link-btn" onClick={() => void load(true)}>
                Повторить
              </button>
            </p>
          )}
          {posts.map((p) => (
            <div key={p.id} className="post-wrap glass">
              <PostCard
                post={p}
                onChange={replace}
                onRemoved={remove}
                onOpenComments={(x) => setOpenPost(x.id)}
                onRepost={(x) => {
                  setRepostOf(x)
                  window.scrollTo({ top: 0 })
                }}
                onAdultConfirmed={() => void load(true)}
              />
            </div>
          ))}
          {loading && posts.length === 0 && (
            <>
              <div className="skeleton" style={{ height: 110 }} />
              <div className="skeleton" style={{ height: 110 }} />
            </>
          )}
          {!loading && posts.length === 0 && !error && (
            <div className="empty">
              <p className="muted">{scope === 'following' ? 'Здесь появятся публикации тех, на кого вы подпишетесь.' : 'Пока нет публикаций. Напишите первую!'}</p>
            </div>
          )}
          {!done && posts.length > 0 && (
            <button className="btn" disabled={loading} aria-busy={loading} onClick={() => void load(false, posts[posts.length - 1].id)}>
              {loading ? 'Загрузка…' : 'Показать ещё'}
            </button>
          )}
        </div>
      </section>
      {openPost !== null && (
        <PostThread
          postId={openPost}
          onClose={closePost}
          onRepost={(p) => {
            closePost()
            setRepostOf(p)
          }}
          onPostChanged={replace}
          onPostRemoved={remove}
        />
      )}
      {openUser && <UserProfileDialog userId={openUser} onClose={() => setOpenUser(null)} onOpenPost={(p) => setOpenPost(p.id)} />}
    </NavContext.Provider>
  )
}
