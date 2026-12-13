import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { supabase } from '../lib/supabase'
import { formatDay, formatTime } from '../lib/format'
import { discardMessage, enqueueMessage, getOutbox, onDelivered, retryMessage, subscribeOutbox } from '../lib/outbox'
import type { ChatSummary, Message, Profile } from '../lib/types'
import { Avatar } from './Avatar'
import { Ticks } from './Ticks'
import { VerifiedBadge } from './VerifiedBadge'

interface Props {
  chat: ChatSummary
  me: Profile
  /** растёт на 1 каждый раз, когда соединение с сервером восстановилось: нужно перечитать историю */
  syncTick: number
  onBack: () => void
  /** чат изменился (прочитан, отправлено сообщение) — обновить список чатов */
  onChanged: () => void
}

function merge(prev: Message[], incoming: Message[]): Message[] {
  const map = new Map<number, Message>()
  for (const m of prev) map.set(m.id, m)
  for (const m of incoming) map.set(m.id, m)
  return Array.from(map.values()).sort((a, b) => a.id - b.id)
}

function humanizeError(message: string): string {
  if (/failed to fetch|network|load failed/i.test(message)) return 'Нет соединения. Попробуйте, когда появится сеть.'
  if (message.includes('message_deleted')) return 'Сообщение уже удалено'
  return 'Не удалось выполнить действие. Попробуйте ещё раз.'
}

export function ChatWindow({ chat, me, syncTick, onBack, onChanged }: Props) {
  const chatId = chat.chat_id
  const [messages, setMessages] = useState<Message[]>([])
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [text, setText] = useState('')
  const [editing, setEditing] = useState<Message | null>(null)
  const [saving, setSaving] = useState(false)
  const [peerReadAt, setPeerReadAt] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged

  const outbox = useSyncExternalStore(subscribeOutbox, getOutbox)
  const pending = outbox.filter((o) => o.chat_id === chatId && !messages.some((m) => m.client_id === o.client_id))

  const markRead = useCallback(() => {
    void supabase.rpc('mark_chat_read', { _chat_id: chatId }).then(() => onChangedRef.current())
  }, [chatId])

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
    setMessages((prev) => merge(prev, (data ?? []) as Message[]))
    markRead()
  }, [chatId, markRead])

  // новый чат: сброс состояния, подписки, первичная загрузка
  useEffect(() => {
    setMessages([])
    setEditing(null)
    setText('')
    setActionError('')
    setLoadError('')
    setPeerReadAt(null)

    void loadMessages()

    void supabase
      .from('chat_members')
      .select('last_read_at')
      .eq('chat_id', chatId)
      .eq('user_id', chat.peer_id)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setPeerReadAt((data as { last_read_at: string }).last_read_at)
      })

    const channel = supabase
      .channel(`chat:${chatId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` },
        (payload) => {
          const row = payload.new as unknown as Message
          if (!row || row.id === undefined) return
          setMessages((prev) => merge(prev, [row]))
          if (payload.eventType === 'INSERT' && row.sender_id !== me.id) markRead()
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'chat_members', filter: `chat_id=eq.${chatId}` },
        (payload) => {
          const row = payload.new as unknown as { user_id: string; last_read_at: string }
          if (row?.user_id === chat.peer_id) setPeerReadAt(row.last_read_at)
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
  }, [chatId, chat.peer_id, me.id, loadMessages, markRead])

  // соединение восстановилось: перечитываем историю, чтобы не пропустить сообщения
  useEffect(() => {
    if (syncTick > 0) void loadMessages()
  }, [syncTick, loadMessages])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, pending.length, chatId])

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
      setActionError(humanizeError(error.message))
      return
    }
    setMessages((prev) => merge(prev, [data as Message]))
    setEditing(null)
    setText('')
    inputRef.current?.focus()
  }

  function send() {
    const body = text.trim()
    if (!body) return
    setActionError('')
    if (editing) {
      void saveEdit(body)
      return
    }
    const item = enqueueMessage(chatId, body)
    if (!item) {
      setActionError('Сессия не готова. Обновите страницу.')
      return
    }
    setText('')
    inputRef.current?.focus()
  }

  async function remove(m: Message) {
    setActionError('')
    const { data, error } = await supabase
      .from('messages')
      .update({ deleted_at: new Date().toISOString(), body: '' })
      .eq('id', m.id)
      .select()
      .single()
    if (error) {
      setActionError(humanizeError(error.message))
      return
    }
    setMessages((prev) => merge(prev, [data as Message]))
    onChangedRef.current()
  }

  function startEdit(m: Message) {
    setEditing(m)
    setText(m.body)
    inputRef.current?.focus()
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
    <section className="glass chat-pane">
      <header className="chat-head">
        <button className="btn btn-icon btn-ghost only-mobile" onClick={onBack} aria-label="Назад">
          ‹
        </button>
        <Avatar name={chat.peer_display_name} seed={chat.peer_id} url={chat.peer_avatar_url} system={isSystem} small />
        <div style={{ minWidth: 0 }}>
          <div className="chat-head-title name-line">
            <span className="ellipsis">{chat.peer_display_name}</span>
            {chat.peer_is_verified && <VerifiedBadge />}
          </div>
          <div className="chat-head-sub">{isSystem ? 'Официальные уведомления' : `@${chat.peer_username}`}</div>
        </div>
      </header>

      <div className="messages">
        {messages.length === 0 && pending.length === 0 && !loadError && (
          <div className="empty">{isSystem ? 'Здесь появятся уведомления' : 'Напишите первое сообщение'}</div>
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

        {messages.map((m) => {
          const day = new Date(m.created_at).toDateString()
          const sep = day !== lastDay
          lastDay = day
          const mine = m.sender_id === me.id
          const deleted = m.deleted_at !== null
          const read = mine && peerReadAt !== null && new Date(m.created_at) <= new Date(peerReadAt)
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {sep && <div className="day-sep glass">{formatDay(m.created_at)}</div>}
              <div className={`bubble-row ${mine ? 'out' : 'in'}`}>
                <div className={`bubble ${mine ? 'out' : 'in'}${deleted ? ' deleted' : ''}${isSystem ? ' system' : ''}`}>
                  {deleted ? 'Сообщение удалено' : m.body}
                  <span className="bubble-meta">
                    {m.edited_at && !deleted ? 'изм. ' : ''}
                    {formatTime(m.created_at)}
                    {mine && !deleted && <Ticks state={read ? 'read' : 'sent'} />}
                  </span>
                  {mine && !deleted && (
                    <div className="bubble-actions">
                      <button className="mini-btn" onClick={() => startEdit(m)}>
                        Изменить
                      </button>
                      <button className="mini-btn" onClick={() => void remove(m)}>
                        Удалить
                      </button>
                    </div>
                  )}
                </div>
              </div>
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
                <div className={`bubble out${o.status === 'failed' ? ' failed' : ' pending'}`}>
                  {o.body}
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
      ) : (
        <>
          {editing && (
            <p className="muted" style={{ padding: '0 18px', margin: '4px 0 0' }}>
              Редактирование сообщения · Esc — отмена
            </p>
          )}
          <div className="composer">
            <textarea
              ref={inputRef}
              className="field"
              rows={1}
              placeholder="Сообщение"
              value={text}
              maxLength={4096}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <button className="btn btn-primary btn-icon" onClick={send} disabled={saving || !text.trim()} aria-label="Отправить">
              ↑
            </button>
          </div>
        </>
      )}
    </section>
  )
}
