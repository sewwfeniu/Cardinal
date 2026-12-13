import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useAuth } from '../auth/AuthContext'
import { supabase } from '../lib/supabase'
import { formatListTime } from '../lib/format'
import { flushOutbox, getOutbox, subscribeOutbox } from '../lib/outbox'
import { useOnline } from '../lib/useOnline'
import type { ChatSummary } from '../lib/types'
import { Avatar } from '../components/Avatar'
import { ChatWindow } from '../components/ChatWindow'
import { ConnectionBanner, type RealtimeState } from '../components/ConnectionBanner'
import { NewChatDialog } from '../components/NewChatDialog'
import { ProfileDialog } from '../components/ProfileDialog'
import { VerifiedBadge } from '../components/VerifiedBadge'
import { WalletDialog } from '../components/WalletDialog'

export function MessengerPage() {
  const { profile } = useAuth()
  const online = useOnline()
  const outbox = useSyncExternalStore(subscribeOutbox, getOutbox)
  const queued = outbox.filter((o) => o.status !== 'failed').length

  const [chats, setChats] = useState<ChatSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [showWallet, setShowWallet] = useState(false)
  const [realtime, setRealtime] = useState<RealtimeState>('connecting')
  const [syncTick, setSyncTick] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wasConnected = useRef(false)

  const loadChats = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_chats')
    if (error) {
      setLoadFailed(true)
    } else {
      setLoadFailed(false)
      setChats((data ?? []) as ChatSummary[])
    }
    setLoaded(true)
  }, [])

  const scheduleReload = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void loadChats(), 250)
  }, [loadChats])

  useEffect(() => {
    void loadChats()
    const channel = supabase
      .channel('inbox')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, scheduleReload)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtime('online')
          // после потери связи могли пропустить события: перечитываем всё и добиваем очередь
          if (wasConnected.current) {
            setSyncTick((t) => t + 1)
            void loadChats()
          }
          wasConnected.current = true
          void flushOutbox()
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtime(wasConnected.current ? 'reconnecting' : 'connecting')
        }
      })
    return () => {
      if (timer.current) clearTimeout(timer.current)
      void supabase.removeChannel(channel)
    }
  }, [loadChats, scheduleReload])

  // сеть вернулась: добиваем очередь и обновляем данные
  useEffect(() => {
    if (!online) return
    void flushOutbox()
    void loadChats()
    if (wasConnected.current) setSyncTick((t) => t + 1)
  }, [online, loadChats])

  // вкладка снова активна: подтянуть свежее
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void flushOutbox()
        void loadChats()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [loadChats])

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return chats
    return chats.filter(
      (c) => c.peer_display_name.toLowerCase().includes(q) || c.peer_username.toLowerCase().includes(q),
    )
  }, [chats, filter])

  const active = chats.find((c) => c.chat_id === activeId) ?? null

  async function onOpened(chatId: string) {
    setShowNew(false)
    await loadChats()
    setActiveId(chatId)
  }

  if (!profile) return <div className="center-screen">Загрузка профиля…</div>

  return (
    <div className={`app${active ? ' has-chat' : ''}`}>
      <aside className="glass sidebar">
        <div className="sidebar-head">
          <button className="btn btn-icon btn-ghost" onClick={() => setShowProfile(true)} aria-label="Профиль" style={{ padding: 0 }}>
            <Avatar name={profile.display_name} seed={profile.id} url={profile.avatar_url} small />
          </button>
          <h1>Чаты</h1>
          <button className="btn btn-icon" onClick={() => setShowWallet(true)} aria-label="Кошелёк" title="Кошелёк">
            ★
          </button>
          <button className="btn btn-icon" onClick={() => setShowNew(true)} aria-label="Новый чат" title="Новый чат">
            +
          </button>
        </div>
        <ConnectionBanner online={online} realtime={realtime} queued={queued} />
        <div className="sidebar-search">
          <input className="field" placeholder="Поиск по чатам" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="chat-list">
          {!loaded && <p className="muted" style={{ padding: 12 }}>Загрузка…</p>}
          {loadFailed && (
            <div style={{ padding: 12 }}>
              <p className="msg-error">Не удалось загрузить чаты</p>
              <button className="btn" onClick={() => void loadChats()}>
                Повторить
              </button>
            </div>
          )}
          {loaded && !loadFailed && chats.length === 0 && (
            <p className="muted" style={{ padding: 12 }}>
              Пока нет чатов. Нажмите «+», чтобы найти человека по юзернейму.
            </p>
          )}
          {visible.map((c) => (
            <div
              key={c.chat_id}
              className={`chat-item${c.chat_id === activeId ? ' active' : ''}`}
              onClick={() => setActiveId(c.chat_id)}
            >
              <Avatar name={c.peer_display_name} seed={c.peer_id} url={c.peer_avatar_url} system={c.peer_is_system} />
              <div className="chat-meta">
                <div className="chat-row">
                  <span className="chat-name name-line">
                    <span className="ellipsis">{c.peer_display_name}</span>
                    {c.peer_is_verified && <VerifiedBadge size={15} />}
                  </span>
                  <span className="chat-time">{formatListTime(c.last_at)}</span>
                </div>
                <div className="chat-row">
                  <span className="chat-last">{c.last_body ?? 'Нет сообщений'}</span>
                  {c.unread > 0 && c.chat_id !== activeId && <span className="badge">{c.unread > 99 ? '99+' : c.unread}</span>}
                </div>
              </div>
            </div>
          ))}
        </div>
      </aside>

      {active ? (
        <ChatWindow
          key={active.chat_id}
          chat={active}
          me={profile}
          syncTick={syncTick}
          onBack={() => setActiveId(null)}
          onChanged={scheduleReload}
        />
      ) : (
        <section className="glass chat-pane">
          <div className="empty">Выберите чат или начните новый</div>
        </section>
      )}

      {showNew && <NewChatDialog onClose={() => setShowNew(false)} onOpened={(id) => void onOpened(id)} />}
      {showProfile && <ProfileDialog onClose={() => setShowProfile(false)} />}
      {showWallet && <WalletDialog userId={profile.id} onClose={() => setShowWallet(false)} />}
    </div>
  )
}
