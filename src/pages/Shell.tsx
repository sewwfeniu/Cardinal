import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useStatus } from '../lib/status'
import { supabase } from '../lib/supabase'
import { JoinChatDialog } from '../components/JoinChatDialog'
import { AdminPanel } from './AdminPanel'
import { FeedTab } from './FeedTab'
import { MessengerPage } from './MessengerPage'
import { MarketTab } from './MarketTab'
import { MusicTab } from './MusicTab'
import { ApproveLoginDialog } from '../components/ApproveLoginDialog'
import { MiniPlayer } from '../components/MiniPlayer'
import { ProfileTab } from './ProfileTab'
import { UserProfileDialog } from '../components/UserProfileDialog'
import { NavContext } from '../lib/nav'

type Tab = 'feed' | 'chats' | 'music' | 'market' | 'profile' | 'admin'

const ICONS: Record<Tab, ReactNode> = {
  feed: (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M8 9h8M8 13h8M8 17h5" />
    </svg>
  ),
  chats: (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4.1A8 8 0 1 1 20 12z" />
    </svg>
  ),
  music: (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 18V6l10-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </svg>
  ),
  market: (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="9" width="17" height="11" rx="3" />
      <path d="M12 9v11M3.5 13.5h17M12 9c-1-4-5.5-4.5-5.5-1.8C6.5 9 9 9 12 9zM12 9c1-4 5.500-4.500 5.500-1.800C17.500 9 15 9 12 9z" />
    </svg>
  ),
  profile: (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c1.5-4 5-5 8-5s6.5 1 8 5" />
    </svg>
  ),
  admin: (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  ),
}

const LABELS: Record<Tab, string> = { feed: 'Лента', chats: 'Чаты', music: 'Музыка', market: 'Маркет', profile: 'Профиль', admin: 'Модерация' }

export function Shell() {
  const { isStaff, mute, freeze } = useStatus()
  const [tab, setTab] = useState<Tab>('chats')
  const [chatOpen, setChatOpen] = useState(false)
  const [wantChat, setWantChat] = useState<string | null>(null)
  // ссылка-приглашение: /c/КОД
  const [joinCode, setJoinCode] = useState<string | null>(() => window.location.pathname.match(/^\/c\/([A-Za-z0-9]+)\/?$/)?.[1] ?? null)
  useEffect(() => {
    if (joinCode) setTab('chats')
  }, [joinCode])
  function closeJoin() {
    setJoinCode(null)
    if (/^\/c\//.test(window.location.pathname)) window.history.pushState(null, '', '/')
  }
  // ссылка на публикацию: /p/123
  const [linkPost, setLinkPost] = useState<number | null>(() => {
    const m = window.location.pathname.match(/^\/p\/(\d+)\/?$/)
    return m ? Number(m[1]) : null
  })
  useEffect(() => {
    if (linkPost !== null) setTab('feed')
  }, [linkPost])
  useEffect(() => {
    const onPop = () => {
      const m = window.location.pathname.match(/^\/p\/(\d+)\/?$/)
      setLinkPost(m ? Number(m[1]) : null)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  function closeLinkPost() {
    setLinkPost(null)
    if (/^\/p\//.test(window.location.pathname)) window.history.pushState(null, '', '/')
  }
  // профиль, открытый из QR-кода, ссылки /u/ID или любого раздела
  const UUID_PATH = /^\/u\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i
  const [viewUser, setViewUser] = useState<string | null>(() => window.location.pathname.match(UUID_PATH)?.[1]?.toLowerCase() ?? null)
  function closeUser() {
    setViewUser(null)
    if (/^\/u\//.test(window.location.pathname)) window.history.pushState(null, '', '/')
  }
  const globalNav = {
    openUser: (id: string) => setViewUser(id),
    openPost: (id: number) => {
      setViewUser(null)
      setLinkPost(id)
    },
    openChat: (id: string) => {
      setViewUser(null)
      setWantChat(id)
      setTab('chats')
    },
  }
  const LOGIN_PATH = /^\/login\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i
  const [loginId, setLoginId] = useState<string | null>(() => window.location.pathname.match(LOGIN_PATH)?.[1]?.toLowerCase() ?? null)
  function closeLogin() {
    setLoginId(null)
    if (/^\/login\//.test(window.location.pathname)) window.history.pushState(null, '', '/')
  }
  const [unread, setUnread] = useState(0)

  // «в сети»: время ставит сервер
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState === 'visible') void supabase.rpc('touch_presence')
    }
    ping()
    const t = setInterval(ping, 60_000)
    document.addEventListener('visibilitychange', ping)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', ping)
    }
  }, [])

  const [dir, setDir] = useState<'next' | 'prev'>('next')
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null)
  function go(t: Tab) {
    const order: Tab[] = isStaff ? ['feed', 'chats', 'music', 'market', 'profile', 'admin'] : ['feed', 'chats', 'music', 'market', 'profile']
    setDir(order.indexOf(t) >= order.indexOf(tab) ? 'next' : 'prev')
    setTab(t)
  }
  function swipeStart(e: React.TouchEvent) {
    const el = e.target as HTMLElement
    const blocked =
      (tab === 'chats' && chatOpen) ||
      !!el.closest('input, textarea, select, canvas, [contenteditable], .modal, .overlay, .no-swipe, .design-grid, .look-grid, .qr-modal') ||
      document.querySelector('.overlay, .modal') !== null
    swipe.current = blocked ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }
  }
  function swipeEnd(e: React.TouchEvent) {
    const s = swipe.current
    swipe.current = null
    if (!s) return
    const dx = e.changedTouches[0].clientX - s.x
    const dy = e.changedTouches[0].clientY - s.y
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2 || Date.now() - s.t > 600) return
    const order: Tab[] = isStaff ? ['feed', 'chats', 'music', 'market', 'profile', 'admin'] : ['feed', 'chats', 'music', 'market', 'profile']
    const next = order[order.indexOf(tab) + (dx < 0 ? 1 : -1)]
    if (next) go(next)
  }

  const tabs: Tab[] = isStaff ? ['feed', 'chats', 'music', 'market', 'profile', 'admin'] : ['feed', 'chats', 'music', 'market', 'profile']
  const restricted = freeze ?? mute

  return (
    <div className={`shell${tab === 'chats' && chatOpen ? ' chat-open' : ''}`}>
      <nav className="rail glass" aria-label="Разделы">
        {tabs.map((t) => (
          <button key={t} className={`rail-btn${tab === t ? ' on' : ''}`} onClick={() => go(t)} aria-current={tab === t}>
            <span className="rail-icon">
              {ICONS[t]}
              {t === 'chats' && unread > 0 && <span className="badge rail-badge">{unread > 99 ? '99+' : unread}</span>}
            </span>
            <span className="rail-label">{LABELS[t]}</span>
          </button>
        ))}
      </nav>

      <NavContext.Provider value={globalNav}>
      <main className={`shell-main dir-${dir}`} onTouchStart={swipeStart} onTouchEnd={swipeEnd}>
        {restricted && (
          <div className="restrict-banner glass-strong">
            {freeze ? 'Аккаунт заморожен' : 'Вам запрещено писать'}
            {restricted.expires_at ? ` до ${new Date(restricted.expires_at).toLocaleString('ru-RU')}` : ' бессрочно'} · {restricted.reason}
          </div>
        )}
        <div className="tab-pane" hidden={tab !== 'feed'}>
          <FeedTab
            initialPost={linkPost}
            onPostClosed={closeLinkPost}
            onOpenChat={(id) => {
              setWantChat(id)
              setTab('chats')
            }}
          />
        </div>
        <div className="tab-pane" hidden={tab !== 'chats'}>
          <MessengerPage onChatOpenChange={setChatOpen} onUnreadChange={setUnread} requestedChat={wantChat} onRequestedHandled={() => setWantChat(null)} />
        </div>
        <div className="tab-pane" hidden={tab !== 'music'}>
          <MusicTab />
        </div>
        <div className="tab-pane" hidden={tab !== 'market'}>
          {tab === 'market' && <MarketTab />}
        </div>
        <div className="tab-pane" hidden={tab !== 'profile'}>
          <ProfileTab />
        </div>
        {isStaff && (
          <div className="tab-pane" hidden={tab !== 'admin'}>
            <AdminPanel />
          </div>
        )}
        <MiniPlayer />
      </main>
      {loginId && <ApproveLoginDialog id={loginId} onClose={closeLogin} />}
      {viewUser && <UserProfileDialog userId={viewUser} onClose={closeUser} onOpenPost={(post) => globalNav.openPost(post.id)} />}
      </NavContext.Provider>
      {joinCode && (
        <JoinChatDialog
          code={joinCode}
          onClose={closeJoin}
          onJoined={(id) => {
            closeJoin()
            setWantChat(id)
            setTab('chats')
          }}
        />
      )}
    </div>
  )
}
