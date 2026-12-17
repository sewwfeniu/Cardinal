import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { errText } from '../lib/api'
import { formatDay, formatPresence, formatTime } from '../lib/format'
import { discardMessage, enqueueMessage, getOutbox, onDelivered, retryMessage, subscribeOutbox } from '../lib/outbox'
import { useStatus } from '../lib/status'
import { supabase } from '../lib/supabase'
import type { ChatSummary, Message, Profile } from '../lib/types'
import { usePresence } from '../lib/usePresence'
import { startRecording, uploadChatFile, voiceSupported, formatDuration, MAX_VOICE_SECONDS, type Recording } from '../lib/chatMedia'
import { Avatar } from './Avatar'
import { EmojiPanel } from './EmojiPanel'
import { MessageContent } from './MessageContent'
import { ChatInfoDialog } from './ChatInfoDialog'
import { ReportDialog } from './ReportDialog'
import { KindIcon } from './KindIcon'
import { Ticks } from './Ticks'
import { Badges, VerifiedBadge } from './VerifiedBadge'
import { Icon } from './Icon'
import { SwipeReply } from './SwipeReply'

interface Props {
  chat: ChatSummary
  me: Profile
  /** растёт на 1 каждый раз, когда соединение с сервером восстановилось: нужно перечитать историю */
  syncTick: number
  onBack: () => void
  /** чат изменился (прочитан, отправлено сообщение) — обновить список чатов */
  onChanged: () => void
}

export interface SenderInfo {
  id: string
  username: string
  display_name: string
  avatar_url: string | null
  is_verified: boolean
}

function senderColor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360
  return `hsl(${h} 55% 42%)`
}

function merge(prev: Message[], incoming: Message[]): Message[] {
  const map = new Map<number, Message>()
  for (const m of prev) map.set(m.id, m)
  for (const m of incoming) map.set(m.id, m)
  return Array.from(map.values()).sort((a, b) => a.id - b.id)
}

export function ChatWindow({ chat, me, syncTick, onBack, onChanged }: Props) {
  const chatId = chat.chat_id
  const { mute, freeze } = useStatus()
  const restriction = freeze ?? mute
  const isDirect = chat.kind === 'direct'
  const peerId = isDirect ? chat.peer_id : null
  const presence = usePresence(chat.peer_is_system ? null : peerId)
  const canModerate = !isDirect && (chat.my_role === 'owner' || chat.my_role === 'admin')

  const [messages, setMessages] = useState<Message[]>([])
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [text, setText] = useState('')
  const [editing, setEditing] = useState<Message | null>(null)
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [saving, setSaving] = useState(false)
  const [peerReadAt, setPeerReadAt] = useState<string | null>(null)
  const [iBlocked, setIBlocked] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [showInfo, setShowInfo] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [stickers, setStickers] = useState<Array<{ id: string; emoji: string }>>([])
  const [uploading, setUploading] = useState<string | null>(null)
  const [recSeconds, setRecSeconds] = useState<number | null>(null)
  const recRef = useRef<Recording | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [senders, setSenders] = useState<Record<string, SenderInfo>>({})
  const [report, setReport] = useState<{ type: 'user' | 'message'; id: string; title: string } | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true) // пользователь у нижнего края — новые сообщения прокручивают вниз
  const lastChatRef = useRef('')
  const edgeRef = useRef<{ x: number; y: number } | null>(null) // жест «смахнуть от левого края — назад»
  const [hasMore, setHasMore] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged

  const outbox = useSyncExternalStore(subscribeOutbox, getOutbox)
  const pending = outbox.filter((o) => o.chat_id === chatId && !messages.some((m) => m.client_id === o.client_id))

  const markRead = useCallback(() => {
    void supabase.rpc('mark_chat_read', { _chat_id: chatId }).then(() => onChangedRef.current())
  }, [chatId])

  const loadSenders = useCallback(async () => {
    if (chat.kind === 'direct') return
    const { data } = await supabase.rpc('chat_senders', { _chat: chatId })
    const map: Record<string, SenderInfo> = {}
    for (const s of (data ?? []) as SenderInfo[]) map[s.id] = s
    setSenders(map)
  }, [chatId, chat.kind])

  const loadMessages = useCallback(async () => {
    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .eq('chat_id', chatId)
      .order('created_at', { ascending: false })
      .limit(100)
    if (error) {
      setLoadError('Не удалось загрузить сообщения')
      return
    }
    setLoadError('')
    setHasMore((h) => h || (data?.length ?? 0) >= 100)
    setMessages((prev) => merge(prev, (data ?? []) as Message[]))
    markRead()
    void loadSenders()
  }, [chatId, markRead, loadSenders])

  // новый чат: сброс состояния, подписки, первичная загрузка
  useEffect(() => {
    setMessages([])
    setReplyTo(null)
    setHasMore(false)
    stickRef.current = true
    setEditing(null)
    setText('')
    setActionError('')
    setLoadError('')
    setPeerReadAt(null)
    setMenuOpen(false)

    void loadMessages()

    setSenders({})
    setShowInfo(false)
    if (peerId) {
      void supabase
        .from('chat_members')
        .select('last_read_at')
        .eq('chat_id', chatId)
        .eq('user_id', peerId)
        .maybeSingle()
        .then(({ data }) => {
          if (data) setPeerReadAt((data as { last_read_at: string }).last_read_at)
        })

      void supabase
        .from('blocks')
        .select('blocked_id')
        .eq('blocked_id', peerId)
        .maybeSingle()
        .then(({ data }) => setIBlocked(Boolean(data)))
    }

    const channel = supabase
      .channel(`chat:${chatId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` },
        (payload) => {
          const row = payload.new as unknown as Message
          if (!row || row.id === undefined) return
          setMessages((prev) => merge(prev, [row]))
          if (row.sender_id !== me.id) setSenders((s) => { if (!s[row.sender_id]) void loadSenders(); return s })
          if (payload.eventType === 'INSERT' && row.sender_id !== me.id) markRead()
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'chat_members', filter: `chat_id=eq.${chatId}` },
        (payload) => {
          const row = payload.new as unknown as { user_id: string; last_read_at: string }
          if (peerId && row?.user_id === peerId) setPeerReadAt(row.last_read_at)
        },
      )
      .subscribe()

    // сообщения из очереди, которые только что дошли до сервера
    const stopDelivered = onDelivered((m) => {
      if (m.chat_id === chatId) setMessages((prev) => merge(prev, [m]))
    })

    return () => {
      stopDelivered()
      void supabase.removeChannel(channel)
    }
  }, [chatId, peerId, me.id, loadMessages, markRead, loadSenders])

  // соединение восстановилось: перечитываем историю, чтобы не пропустить сообщения
  useEffect(() => {
    if (syncTick > 0) void loadMessages()
  }, [syncTick, loadMessages])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const switched = lastChatRef.current !== chatId
    lastChatRef.current = chatId
    const lastMine = messages.length > 0 && messages[messages.length - 1].sender_id === me.id
    if (switched || stickRef.current || lastMine || pending.length > 0) {
      el.scrollTo({ top: el.scrollHeight, behavior: switched ? ('instant' as ScrollBehavior) : 'smooth' })
    }
  }, [messages.length, pending.length, chatId]) // eslint-disable-line react-hooks/exhaustive-deps

  function onScrollList() {
    const el = listRef.current
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }

  async function loadOlder() {
    const el = listRef.current
    const first = messages[0]
    if (!first || loadingOlder) return
    setLoadingOlder(true)
    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .eq('chat_id', chatId)
      .lt('created_at', first.created_at)
      .order('created_at', { ascending: false })
      .limit(50)
    setLoadingOlder(false)
    if (error) return setActionError(errText(error))
    const rows = (data ?? []) as Message[]
    if (rows.length < 50) setHasMore(false)
    const prevHeight = el?.scrollHeight ?? 0
    const prevTop = el?.scrollTop ?? 0
    stickRef.current = false
    setMessages((prev) => merge(prev, rows))
    requestAnimationFrame(() => {
      if (el) el.scrollTo({ top: el.scrollHeight - prevHeight + prevTop, behavior: 'instant' as ScrollBehavior })
    })
    void loadSenders()
  }

  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [text])

  async function saveEdit(body: string) {
    if (!editing || saving) return
    setSaving(true)
    setActionError('')
    const { data, error } = await supabase.from('messages').update({ body }).eq('id', editing.id).select().single()
    setSaving(false)
    if (error) {
      setActionError(errText(error))
      return
    }
    setMessages((prev) => merge(prev, [data as Message]))
    setEditing(null)
    setText('')
    inputRef.current?.focus()
  }

  useEffect(() => {
    if (!panelOpen || stickers.length > 0) return
    void supabase
      .from('stickers')
      .select('id, emoji')
      .order('sort_order')
      .then(({ data }) => setStickers((data ?? []) as Array<{ id: string; emoji: string }>))
  }, [panelOpen, stickers.length])

  // таймер записи голоса; через 10 минут запись останавливается и отправляется сама
  useEffect(() => {
    if (recSeconds === null) return
    const t = setInterval(() => setRecSeconds((s) => (s === null ? null : s + 1)), 1000)
    return () => clearInterval(t)
  }, [recSeconds === null]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (recSeconds !== null && recSeconds >= MAX_VOICE_SECONDS) void finishVoice()
  }, [recSeconds]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => recRef.current?.cancel(), [])

  async function sendFiles(list: FileList | null) {
    if (!list || list.length === 0 || restriction) return
    setActionError('')
    const files = Array.from(list).slice(0, 10)
    if (fileRef.current) fileRef.current.value = ''
    for (let i = 0; i < files.length; i++) {
      setUploading(files.length > 1 ? `Загрузка ${i + 1} из ${files.length}…` : 'Загрузка…')
      try {
        const up = await uploadChatFile(chatId, me.id, files[i])
        // подпись к первому файлу берём из поля ввода
        const caption = i === 0 ? text.trim() : ''
        if (!enqueueMessage(chatId, caption, up)) throw new Error('session')
        if (i === 0 && caption) setText('')
      } catch (e) {
        setActionError(`${files[i].name}: ${errText(e as { message?: string }, 'не удалось загрузить')}`)
        break
      }
    }
    setUploading(null)
  }

  function sendSticker(id: string) {
    if (restriction) return
    setPanelOpen(false)
    if (!enqueueMessage(chatId, '', { kind: 'sticker', attachment: { sticker: id } })) setActionError('Сессия не готова. Обновите страницу.')
  }

  async function beginVoice() {
    setActionError('')
    try {
      recRef.current = await startRecording()
      setRecSeconds(0)
    } catch {
      setActionError('Нет доступа к микрофону. Разрешите его в настройках браузера.')
    }
  }

  async function finishVoice() {
    const rec = recRef.current
    if (!rec) return
    recRef.current = null
    setRecSeconds(null)
    try {
      const { file, seconds } = await rec.stop()
      if (seconds < 0.7) return // случайное нажатие
      setUploading('Отправка голосового…')
      const up = await uploadChatFile(chatId, me.id, file, { voiceSeconds: seconds })
      if (!enqueueMessage(chatId, '', up)) throw new Error('session')
    } catch (e) {
      setActionError(errText(e as { message?: string }, 'Не удалось отправить голосовое'))
    } finally {
      setUploading(null)
    }
  }

  function cancelVoice() {
    recRef.current?.cancel()
    recRef.current = null
    setRecSeconds(null)
  }

  function send() {
    const body = text.trim()
    if (!body || restriction) return
    setActionError('')
    if (editing) {
      void saveEdit(body)
      return
    }
    const item = enqueueMessage(chatId, body, replyTo ? { reply_to: replyTo.id } : undefined)
    if (!item) {
      setActionError('Сессия не готова. Обновите страницу.')
      return
    }
    setText('')
    setReplyTo(null)
    inputRef.current?.focus()
  }

  function startReply(m: Message) {
    if (restriction || m.deleted_at) return
    setReplyTo(m)
    setSelectedId(null)
    inputRef.current?.focus()
  }

  function quotePreview(m: Message | undefined): string {
    if (!m) return 'Сообщение'
    if (m.deleted_at) return 'Сообщение удалено'
    const label: Record<string, string> = { image: 'Фото', video: 'Видео', file: 'Файл', voice: 'Голосовое', sticker: 'Стикер' }
    return m.body || label[m.kind] || 'Сообщение'
  }

  function jumpTo(id: number) {
    const el = document.getElementById(`msg-${id}`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 1200)
  }

  async function remove(m: Message) {
    setActionError('')
    const { error } = await supabase.rpc('delete_chat_message', { _id: m.id })
    if (error) {
      setActionError(errText(error))
      return
    }
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, body: '', deleted_at: new Date().toISOString() } : x)))
    onChangedRef.current()
  }

  function startEdit(m: Message) {
    setEditing(m)
    setText(m.body)
    inputRef.current?.focus()
  }

  async function block(on: boolean) {
    setMenuOpen(false)
    setActionError('')
    if (on && !window.confirm(`Заблокировать ${chat.peer_display_name}? Вы не сможете писать друг другу.`)) return
    const { error } = await supabase.rpc(on ? 'block_user' : 'unblock_user', { _uid: chat.peer_id as string })
    if (error) setActionError(errText(error))
    else setIBlocked(on)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    } else if (e.key === 'Escape' && editing) {
      setEditing(null)
      setText('')
    }
  }

  const isSystem = chat.peer_is_system
  let lastDay = ''

  return (
    <section
      className="glass chat-pane"
      onTouchStart={(e) => {
        const x = e.touches[0].clientX
        edgeRef.current = x < 28 ? { x, y: e.touches[0].clientY } : null
      }}
      onTouchEnd={(e) => {
        const s = edgeRef.current
        edgeRef.current = null
        if (!s) return
        const t = e.changedTouches[0]
        if (t.clientX - s.x > 80 && Math.abs(t.clientY - s.y) < 60 && window.matchMedia('(max-width: 800px)').matches) onBack()
      }}
    >
      <header className="chat-head">
        <button className="btn btn-icon btn-ghost only-mobile" onClick={onBack} aria-label="Назад">
          <Icon name="back" />
        </button>
        <button
          className="head-main"
          onClick={() => !isDirect && setShowInfo(true)}
          style={{ cursor: isDirect ? 'default' : 'pointer' }}
          aria-label={isDirect ? undefined : 'Информация о чате'}
        >
          <Avatar name={chat.peer_display_name} seed={chat.peer_id ?? chat.chat_id} url={chat.peer_avatar_url} system={isSystem} small />
          <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
            <div className="chat-head-title name-line">
              <KindIcon kind={chat.kind} />
              <span className="ellipsis">{chat.peer_display_name}</span>
              {chat.kind === 'direct' && chat.peer_id ? <Badges userId={chat.peer_id} verified={chat.peer_is_verified} /> : chat.peer_is_verified && <VerifiedBadge />}
            </div>
            <div className={`chat-head-sub${presence?.online ? ' online' : ''}`}>
              {isSystem
                ? 'Официальные уведомления'
                : !isDirect
                  ? `${Number(chat.member_count).toLocaleString('ru-RU')} ${chat.kind === 'channel' ? 'подписчиков' : 'участников'}`
                  : presence
                    ? formatPresence(presence)
                    : `@${chat.peer_username}`}
            </div>
          </div>
        </button>
        {!isDirect && (
          <button className="btn btn-icon btn-ghost" onClick={() => setShowInfo(true)} aria-label="Информация о чате">
            <Icon name="info" />
          </button>
        )}
        {!isSystem && isDirect && (
          <div className="menu-anchor">
            <button className="btn btn-icon btn-ghost" onClick={() => setMenuOpen((v) => !v)} aria-label="Меню чата">
              <Icon name="more" />
            </button>
            {menuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
                <div className="popup-menu glass-strong">
                  <button
                    onClick={() => {
                      setMenuOpen(false)
                      setReport({ type: 'user', id: chat.peer_id as string, title: `Пожаловаться на ${chat.peer_display_name}` })
                    }}
                  >
                    Пожаловаться
                  </button>
                  <button className="danger-text" onClick={() => void block(!iBlocked)}>
                    {iBlocked ? 'Разблокировать' : 'Заблокировать'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </header>

      <div className="messages" ref={listRef} onScroll={onScrollList}>
        {hasMore && (
          <button className="btn btn-ghost older-btn" disabled={loadingOlder} aria-busy={loadingOlder} onClick={() => void loadOlder()}>
            Показать ранее
          </button>
        )}
        {messages.length === 0 && pending.length === 0 && !loadError && (
          <div className="empty">
            <div className="welcome-empty">
              <div className="welcome-art" aria-hidden="true">{isSystem ? '🔔' : chat.kind === 'channel' ? '📣' : chat.kind === 'group' ? '👥' : '👋'}</div>
              <h3>{isSystem ? 'Здесь появятся уведомления' : chat.kind === 'channel' ? 'В канале пока тихо' : chat.kind === 'group' ? 'Группа создана' : 'Сообщений пока нет'}</h3>
              <p>{isSystem ? 'Безопасность аккаунта, покупки и переводы.' : chat.kind === 'channel' ? 'Опубликуйте первую запись, когда будете готовы.' : chat.kind === 'group' ? 'Напишите первое сообщение и пригласите друзей по ссылке.' : 'Поздоровайтесь — напишите первое сообщение.'}</p>
            </div>
          </div>
        )}
        {loadError && (
          <div className="empty">
            <div>
              <p className="msg-error">{loadError}</p>
              <button className="btn" onClick={() => void loadMessages()}>
                Повторить
              </button>
            </div>
          </div>
        )}

        {messages.map((m, idx) => {
          const day = new Date(m.created_at).toDateString()
          const sep = day !== lastDay
          lastDay = day
          const mine = m.sender_id === me.id
          const prev = idx > 0 && !sep ? messages[idx - 1] : null
          const next = idx < messages.length - 1 ? messages[idx + 1] : null
          const firstOfRun = !prev || prev.sender_id !== m.sender_id
          const lastOfRun = !next || next.sender_id !== m.sender_id || new Date(next.created_at).toDateString() !== day
          const deleted = m.deleted_at !== null
          const read = mine && isDirect && peerReadAt !== null && new Date(m.created_at) <= new Date(peerReadAt)
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {sep && <div className="day-sep glass">{formatDay(m.created_at)}</div>}
              <SwipeReply className={`bubble-row ${mine ? 'out' : 'in'}${firstOfRun ? ' run-start' : ''}`} disabled={deleted || isSystem || Boolean(restriction)} onReply={() => startReply(m)}>
                <div id={`msg-${m.id}`}
                  className={`bubble ${mine ? 'out' : 'in'}${m.kind === 'sticker' && !deleted ? ' sticker' : ''}${m.kind === 'image' || m.kind === 'video' ? ' has-media' : ''}${deleted ? ' deleted' : ''}${isSystem ? ' system' : ''}${lastOfRun ? ' run-end' : ''}${selectedId === m.id ? ' selected' : ''}`}
                  onClick={() => !deleted && setSelectedId(selectedId === m.id ? null : m.id)}
                >
                  {!mine && !isDirect && !deleted && firstOfRun && senders[m.sender_id] && (
                    <span className="sender-name" style={{ color: senderColor(m.sender_id) }}>
                      {senders[m.sender_id].display_name}
                      <Badges userId={m.sender_id} verified={senders[m.sender_id].is_verified} size={12} />
                    </span>
                  )}
                  {!deleted && m.reply_to ? (
                    <button
                      className="quote"
                      onClick={(e) => {
                        e.stopPropagation()
                        jumpTo(m.reply_to as number)
                      }}
                    >
                      <b>{(() => { const q = messages.find((x) => x.id === m.reply_to); return q ? (q.sender_id === me.id ? 'Вы' : (senders[q.sender_id]?.display_name ?? chat.peer_display_name)) : 'Ответ' })()}</b>
                      <span>{quotePreview(messages.find((x) => x.id === m.reply_to))}</span>
                    </button>
                  ) : null}
                  {deleted ? 'Сообщение удалено' : <MessageContent m={m} />}
                  <span className="bubble-meta">
                    {m.edited_at && !deleted ? 'изм. ' : ''}
                    {formatTime(m.created_at)}
                    {mine && !deleted && <Ticks state={read ? 'read' : 'sent'} />}
                  </span>
                  {mine && !deleted && (
                    <div className="bubble-actions">
                      <button className="mini-btn" onClick={() => startReply(m)} disabled={Boolean(restriction)}>
                        Ответить
                      </button>
                      {(m.kind === 'text' || m.kind === 'image' || m.kind === 'video' || m.kind === 'file') && (
                        <button className="mini-btn" onClick={() => startEdit(m)} disabled={Boolean(restriction)}>
                          Изменить
                        </button>
                      )}
                      <button className="mini-btn" onClick={() => void remove(m)}>
                        Удалить
                      </button>
                    </div>
                  )}
                  {!mine && !deleted && !isSystem && (
                    <div className="bubble-actions">
                      <button className="mini-btn" onClick={() => startReply(m)} disabled={Boolean(restriction)}>
                        Ответить
                      </button>
                      {canModerate && (
                        <button className="mini-btn" onClick={() => void remove(m)}>
                          Удалить
                        </button>
                      )}
                      <button
                        className="mini-btn"
                        onClick={() => setReport({ type: 'message', id: String(m.id), title: 'Пожаловаться на сообщение' })}
                      >
                        Пожаловаться
                      </button>
                    </div>
                  )}
                </div>
              </SwipeReply>
            </div>
          )
        })}

        {pending.map((o) => {
          const day = new Date(o.created_at).toDateString()
          const sep = day !== lastDay
          lastDay = day
          return (
            <div key={o.client_id} style={{ display: 'contents' }}>
              {sep && <div className="day-sep glass">{formatDay(o.created_at)}</div>}
              <div className="bubble-row out">
                <div className={`bubble out${o.kind === 'sticker' ? ' sticker' : ''}${o.status === 'failed' ? ' failed' : ' pending'}`}>
                  <MessageContent m={{ kind: o.kind ?? 'text', body: o.body, attachment: o.attachment ?? null }} />
                  <span className="bubble-meta">
                    {formatTime(o.created_at)}
                    <Ticks state={o.status === 'failed' ? 'failed' : 'sending'} />
                  </span>
                  {o.status === 'failed' && (
                    <div className="bubble-fail">
                      <span>{o.error ?? 'Не отправлено'}</span>
                      <button className="mini-btn" onClick={() => retryMessage(o.client_id)}>
                        Повторить
                      </button>
                      <button className="mini-btn" onClick={() => discardMessage(o.client_id)}>
                        Удалить
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
        <div ref={bottomRef} />
      </div>

      {actionError && <p className="msg-error" style={{ padding: '0 16px' }}>{actionError}</p>}

      {isSystem ? (
        <p className="muted" style={{ textAlign: 'center', padding: '12px 16px 16px', margin: 0 }}>
          Это официальный бот Cardinal. Отвечать в этом чате нельзя.
        </p>
      ) : !isDirect && !chat.can_post ? (
        <p className="muted" style={{ textAlign: 'center', padding: '12px 16px 16px', margin: 0 }}>
          {chat.kind === 'channel' ? 'Писать в канал могут только администраторы' : 'Администраторы запретили вам писать в этой группе'}
        </p>
      ) : iBlocked ? (
        <div className="composer-note">
          <span>Вы заблокировали этого пользователя</span>
          <button className="btn" onClick={() => void block(false)}>
            Разблокировать
          </button>
        </div>
      ) : restriction ? (
        <p className="muted" style={{ textAlign: 'center', padding: '12px 16px 16px', margin: 0 }}>
          {freeze ? 'Аккаунт заморожен' : 'Вам запрещено писать'}
          {restriction.expires_at ? ` до ${new Date(restriction.expires_at).toLocaleString('ru-RU')}` : ' бессрочно'}. Причина: {restriction.reason}
        </p>
      ) : (
        <>
          {replyTo && !editing && (
            <div className="reply-bar glass">
              <span className="reply-line" />
              <div className="reply-text">
                <b>{replyTo.sender_id === me.id ? 'Вы' : (senders[replyTo.sender_id]?.display_name ?? chat.peer_display_name)}</b>
                <span className="ellipsis">{quotePreview(replyTo)}</span>
              </div>
              <button className="icon-btn" onClick={() => setReplyTo(null)} aria-label="Отменить ответ">
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
          {editing && (
            <p className="muted" style={{ padding: '0 18px', margin: '4px 0 0' }}>
              Редактирование сообщения · Esc — отмена
            </p>
          )}
          {panelOpen && <EmojiPanel stickers={stickers} onSticker={sendSticker} onEmoji={(e) => { setText((t) => t + e); inputRef.current?.focus() }} />}
          {uploading && <p className="muted" style={{ padding: '0 18px', margin: '4px 0 0' }}>{uploading}</p>}
          {recSeconds !== null ? (
            <div className="composer recording">
              <button className="btn btn-icon btn-ghost" onClick={cancelVoice} aria-label="Отменить запись">
                <Icon name="close" />
              </button>
              <span className="rec-dot" />
              <span className="rec-time">{formatDuration(recSeconds)}</span>
              <span className="muted" style={{ flex: 1 }}>Идёт запись…</span>
              <button className="btn btn-primary btn-icon" onClick={() => void finishVoice()} aria-label="Отправить голосовое">
                <Icon name="send" />
              </button>
            </div>
          ) : (
          <div className="composer">
            {!editing && (
              <>
                <button className="btn btn-icon btn-ghost" onClick={() => fileRef.current?.click()} disabled={Boolean(uploading)} aria-label="Прикрепить файл">
                  <Icon name="clip" />
                </button>
                <input ref={fileRef} type="file" multiple hidden onChange={(e) => void sendFiles(e.target.files)} />
              </>
            )}
            <textarea
              ref={inputRef}
              className="field"
              rows={1}
              placeholder="Сообщение"
              value={text}
              maxLength={4096}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              onFocus={() => setPanelOpen(false)}
            />
            {!editing && (
              <button className={`btn btn-icon btn-ghost${panelOpen ? ' on' : ''}`} onClick={() => setPanelOpen((v) => !v)} aria-label="Эмодзи и стикеры">
                <Icon name="smile" />
              </button>
            )}
            {text.trim() || editing || !voiceSupported() ? (
              <button className="btn btn-primary btn-icon" onClick={send} disabled={saving || !text.trim()} aria-busy={saving} aria-label="Отправить">
                <Icon name="send" />
              </button>
            ) : (
              <button className="btn btn-primary btn-icon" onClick={() => void beginVoice()} disabled={Boolean(uploading)} aria-label="Записать голосовое">
                <Icon name="mic" />
              </button>
            )}
          </div>
          )}
        </>
      )}

      {showInfo && <ChatInfoDialog chat={chat} meId={me.id} onClose={() => setShowInfo(false)} onChanged={onChanged} onLeft={onBack} />}
      {report && <ReportDialog type={report.type} targetId={report.id} title={report.title} onClose={() => setReport(null)} />}
    </section>
  )
}
