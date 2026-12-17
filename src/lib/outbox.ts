// Очередь отправки сообщений.
// Сообщение сначала попадает в очередь (и в localStorage), потом уходит на сервер.
// Нет сети — оно ждёт и уходит само. Повтор безопасен: у каждого сообщения свой client_id,
// сервер не создаст дубль (уникальный индекс sender_id + client_id).

import { supabase } from './supabase'
import type { Attachment, Message, MessageKind } from './types'

export type OutboxStatus = 'queued' | 'sending' | 'failed'

export interface OutboxItem {
  client_id: string
  chat_id: string
  sender_id: string
  body: string
  kind?: MessageKind
  attachment?: Attachment | null
  reply_to?: number | null
  created_at: string
  status: OutboxStatus
  error?: string
}

let userId: string | null = null
let items: OutboxItem[] = []
let flushing = false
let retryTimer: ReturnType<typeof setTimeout> | null = null
let retryAttempt = 0

const listeners = new Set<() => void>()
const deliveredListeners = new Set<(m: Message) => void>()

const storageKey = (uid: string) => `cardinal:outbox:${uid}`

function persist(): void {
  if (!userId) return
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(items))
  } catch {
    /* хранилище недоступно — очередь живёт только в памяти */
  }
}

function emit(): void {
  items = items.slice() // новая ссылка для useSyncExternalStore
  persist()
  listeners.forEach((l) => l())
}

function isNetworkError(status: number, message: string | undefined): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  if (status === 0 || status >= 500) return true
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message ?? '')
}

function humanizeError(message: string): string {
  if (message.includes('row-level security') || message.includes('permission')) {
    return 'Отправка запрещена: вы ограничены или один из вас заблокировал другого'
  }
  return 'Не удалось отправить сообщение'
}

function scheduleRetry(): void {
  if (retryTimer) return
  retryAttempt += 1
  const delay = Math.min(2000 * 2 ** (retryAttempt - 1), 30_000)
  retryTimer = setTimeout(() => {
    retryTimer = null
    void flushOutbox()
  }, delay)
}

export function initOutbox(uid: string): void {
  if (userId === uid) return
  userId = uid
  let loaded: OutboxItem[] = []
  try {
    const raw = localStorage.getItem(storageKey(uid))
    if (raw) loaded = JSON.parse(raw) as OutboxItem[]
  } catch {
    loaded = []
  }
  // всё, что «отправлялось» при закрытии вкладки, ставим обратно в очередь
  items = loaded.map((i) => (i.status === 'sending' ? { ...i, status: 'queued' as const } : i))
  emit()
  void flushOutbox()
}

export function resetOutbox(): void {
  userId = null
  items = []
  retryAttempt = 0
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  listeners.forEach((l) => l())
}

export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getOutbox(): OutboxItem[] {
  return items
}

export function onDelivered(listener: (m: Message) => void): () => void {
  deliveredListeners.add(listener)
  return () => deliveredListeners.delete(listener)
}

export function enqueueMessage(chatId: string, body: string, extra?: { kind?: MessageKind; attachment?: Attachment; reply_to?: number | null }): OutboxItem | null {
  if (!userId) return null
  const item: OutboxItem = {
    client_id: crypto.randomUUID(),
    chat_id: chatId,
    sender_id: userId,
    body,
    kind: extra?.kind ?? 'text',
    attachment: extra?.attachment ?? null,
    reply_to: extra?.reply_to ?? null,
    created_at: new Date().toISOString(),
    status: 'queued',
  }
  items = [...items, item]
  emit()
  void flushOutbox()
  return item
}

export function retryMessage(clientId: string): void {
  items = items.map((i) => (i.client_id === clientId ? { ...i, status: 'queued' as const, error: undefined } : i))
  emit()
  void flushOutbox()
}

export function discardMessage(clientId: string): void {
  items = items.filter((i) => i.client_id !== clientId)
  emit()
}

function deliver(m: Message): void {
  deliveredListeners.forEach((l) => l(m))
}

function patch(clientId: string, change: Partial<OutboxItem>): void {
  items = items.map((i) => (i.client_id === clientId ? { ...i, ...change } : i))
  emit()
}

function remove(clientId: string): void {
  items = items.filter((i) => i.client_id !== clientId)
  emit()
}

/** Отправляет всё, что ждёт в очереди, по порядку. Безопасно вызывать сколько угодно раз. */
export async function flushOutbox(): Promise<void> {
  if (flushing || !userId) return
  flushing = true
  try {
    for (;;) {
      const next = items.find((i) => i.status === 'queued')
      if (!next) {
        retryAttempt = 0
        break
      }
      if (!navigator.onLine) break // дождёмся события online

      patch(next.client_id, { status: 'sending' })

      const { data, error, status } = await supabase
        .from('messages')
        .insert({
          client_id: next.client_id,
          chat_id: next.chat_id,
          sender_id: next.sender_id,
          body: next.body,
          kind: next.kind ?? 'text',
          attachment: next.attachment ?? null,
          // колонку отправляем только в ответах: так старая версия базы без reply_to не ломается
          ...(next.reply_to ? { reply_to: next.reply_to } : {}),
        })
        .select()
        .single()

      if (!error && data) {
        deliver(data as Message)
        remove(next.client_id)
        retryAttempt = 0
        continue
      }

      // Ответ потерялся, а сообщение уже дошло: подтягиваем его и считаем доставленным
      if (error?.code === '23505') {
        const { data: existing } = await supabase
          .from('messages')
          .select('*')
          .eq('sender_id', next.sender_id)
          .eq('client_id', next.client_id)
          .maybeSingle()
        if (existing) deliver(existing as Message)
        remove(next.client_id)
        continue
      }

      // Сервер просит подождать (лимит отправки) — вернём в очередь и повторим позже
      if (error?.message.includes('rate_limit')) {
        patch(next.client_id, { status: 'queued' })
        scheduleRetry()
        break
      }

      if (isNetworkError(status, error?.message)) {
        patch(next.client_id, { status: 'queued' })
        scheduleRetry()
        break
      }

      patch(next.client_id, { status: 'failed', error: humanizeError(error?.message ?? '') })
    }
  } finally {
    flushing = false
  }
}
