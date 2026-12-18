import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { errText } from '../lib/api'
import { formatJoined } from '../lib/format'
import { normalizePost, num, type Post, type PublicUser } from '../lib/feed'
import { useNav } from '../lib/nav'
import { supabase } from '../lib/supabase'
import { Avatar } from './Avatar'
import { PostCard } from './PostCard'
import { ReportDialog } from './ReportDialog'
import { Badges } from './VerifiedBadge'
import { Overlay } from './Overlay'
import { Icon } from './Icon'
import { GiftShelf } from './GiftShelf'
import { ProfileMusic } from './ProfileMusic'
import { CrestCardDialog } from './CrestCardDialog'
import { CrestIcon } from './Coin'
import { useCard } from '../lib/card'
import { RatingBadge } from './RatingCard'
import { useBadge } from '../lib/badges'
import { IdChip } from './IdChip'
import { backdropTint } from '../lib/gifts'
import { SendGiftDialog } from './SendGiftDialog'

export function UserProfileDialog({ userId, onClose, onOpenPost }: { userId: string; onClose: () => void; onOpenPost: (p: Post) => void }) {
  const { profile } = useAuth()
  const nav = useNav()
  const [u, setU] = useState<PublicUser | null>(null)
  const [missing, setMissing] = useState(false)
  const [posts, setPosts] = useState<Post[]>([])
  const [error, setError] = useState('')
  const [report, setReport] = useState(false)
  const [gifting, setGifting] = useState(false)
  const [card, setCard] = useState(false)
  const badge = useBadge(userId)
  const [giftKey, setGiftKey] = useState(0)
  const [number, setNumber] = useState<string | null>(null)
  const me = profile?.id === userId
  const theirCard = useCard(userId)

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.rpc('user_public', { _uid: userId }),
      supabase.rpc('feed_posts', { _author: userId, _limit: 30 }),
    ])
    const row = (a.data as PublicUser[] | null)?.[0]
    if (row) setU({ ...row, followers: num(row.followers), following: num(row.following), posts: num(row.posts) })
    else setMissing(true)
    setPosts(((b.data ?? []) as Record<string, unknown>[]).map(normalizePost))
    const n = await supabase.rpc('profile_number', { _uid: userId })
    setNumber((n.data as string | null) ?? null)
  }, [userId])

  useEffect(() => {
    void load()
  }, [load])

  async function toggleFollow() {
    if (!u) return
    const { error: e } = await supabase.rpc(u.i_follow ? 'unfollow_user' : 'follow_user', { _uid: u.id })
    if (e) setError(errText(e))
    else await load()
  }

  async function message() {
    if (!u) return
    const { data, error: e } = await supabase.rpc('start_direct_chat', { _other: u.id })
    if (e || !data) return setError(errText(e, 'Не удалось открыть чат'))
    onClose()
    nav.openChat(data as string)
  }

  async function block() {
    if (!u || !window.confirm(u.i_blocked ? 'Разблокировать пользователя?' : 'Заблокировать пользователя? Вы не будете видеть друг друга.')) return
    const { error: e } = await supabase.rpc(u.i_blocked ? 'unblock_user' : 'block_user', { _uid: u.id })
    if (e) setError(errText(e))
    else await load()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal thread" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Профиль</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        {missing && <p className="muted">Пользователь недоступен.</p>}
        {!u && !missing && <div className="skeleton" style={{ height: 120 }} />}
        {u && (
          <>
            {u.banner_url && <div className="profile-banner" style={{ backgroundImage: `url("${u.banner_url}")` }} />}
            <div className={`user-head${u.banner_url ? ' with-banner' : ''}${!badge?.st_backdrop && badge?.theme ? ' ' + badge.theme : ''}`} style={{ backgroundImage: backdropTint(badge?.st_backdrop) }}>
              <Avatar name={u.display_name} seed={u.id} url={u.avatar_url} system={u.is_system} userId={u.id} />
              <div>
                <b style={{ fontSize: 18 }}>
                  {u.display_name} <Badges userId={u.id} verified={u.is_verified} size={18} /> {!u.is_system && <RatingBadge userId={u.id} self={false} />}
                </b>
                <div className="muted">@{u.username}</div>
                {u.public_id !== null && u.public_id !== undefined && !u.is_system && <IdChip id={u.public_id} />}
                {number && <div className="number-chip">#{number}</div>}
                
                <div className="muted">{formatJoined(u.created_at)}</div>
              </div>
            </div>
            {u.bio && <p className="post-body">{u.bio}</p>}
            <div className="stats">
              <span>
                <b>{u.posts}</b> публ.
              </span>
              <span>
                <b>{u.followers}</b> подписчиков
              </span>
              <span>
                <b>{u.following}</b> подписок
              </span>
            </div>
            {error && <p className="msg-error">{error}</p>}
            {!me && !u.is_system && (
              <div className="row-2">
                {!u.i_blocked && !u.blocked_me && (
                  <button className={`btn ${u.i_follow ? '' : 'btn-primary'}`} onClick={() => void toggleFollow()}>
                    {u.i_follow ? 'Отписаться' : u.follows_me ? 'Подписаться в ответ' : 'Подписаться'}
                  </button>
                )}
                {!u.i_blocked && !u.blocked_me && (
                  <button className="btn" onClick={() => void message()}>
                    Написать
                  </button>
                )}
                {!u.i_blocked && !u.blocked_me && (
                  <button className="btn" onClick={() => setGifting(true)}>
                    Подарить
                  </button>
                )}
              </div>
            )}
            {!me && !u.is_system && (
              <div className="row-2">
                <button className="btn" onClick={() => void block()}>
                  {u.i_blocked ? 'Разблокировать' : 'Заблокировать'}
                </button>
                <button className="btn" onClick={() => setReport(true)}>
                  Пожаловаться
                </button>
              </div>
            )}
            {!u.is_system && !me && theirCard.card?.show_card && (
              <button type="button" className="glass balance-row" onClick={() => setCard(true)}>
                <span className="balance-row-label">
                  <CrestIcon size={22} /> Карта Cardinal
                </span>
                <span className="balance-row-amount muted">
                  Отправить crest <span className="chev">›</span>
                </span>
              </button>
            )}
            {!u.is_system && (
              <>
                <ProfileMusic userId={u.id} />
                <h3 className="sub-h">Подарки</h3>
                <GiftShelf userId={u.id} reloadKey={giftKey} />
              </>
            )}
            <h3 className="sub-h">Публикации</h3>
            {posts.length === 0 && <p className="muted">Публикаций пока нет.</p>}
            {posts.map((p) => (
              <div key={p.id} className="post-wrap glass">
                <PostCard
                  post={p}
                  onChange={(np) => setPosts(posts.map((x) => (x.id === np.id ? np : x)))}
                  onRemoved={(id) => setPosts(posts.filter((x) => x.id !== id))}
                  onOpenComments={onOpenPost}
                  onAdultConfirmed={() => void load()}
                />
              </div>
            ))}
          </>
        )}
        {card && u && <CrestCardDialog self={false} user={{ id: u.id, display_name: u.display_name, username: u.username, avatar_url: u.avatar_url, is_verified: u.is_verified }} onClose={() => setCard(false)} />}
        {gifting && u && <SendGiftDialog to={{ id: u.id, display_name: u.display_name }} onClose={() => setGifting(false)} onSent={() => setGiftKey((k) => k + 1)} />}
        {report && u && <ReportDialog type="user" targetId={u.id} title={`Пожаловаться на @${u.username}`} onClose={() => setReport(false)} />}
      </div>
    </Overlay>
  )
}
