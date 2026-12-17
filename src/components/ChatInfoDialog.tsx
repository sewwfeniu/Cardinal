import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import { useOutsideClose } from '../lib/useOutsideClose'
import type { ChatSummary, Profile } from '../lib/types'
import { Avatar } from './Avatar'
import { KindIcon } from './KindIcon'
import { Badges, VerifiedBadge } from './VerifiedBadge'
import { Overlay } from './Overlay'
import { Icon } from './Icon'

interface Info {
  chat_id: string
  kind: 'group' | 'channel'
  title: string
  description: string
  is_public: boolean
  is_verified: boolean
  member_count: number
  my_role: 'owner' | 'admin' | 'member'
  can_post: boolean
  invite_code: string | null
  created_at: string
}

interface Member {
  user_id: string
  username: string
  display_name: string
  avatar_url: string | null
  is_verified: boolean
  role: 'owner' | 'admin' | 'member'
  can_post: boolean
}

const ROLE: Record<string, string> = { owner: 'Владелец', admin: 'Админ' }

interface Props {
  chat: ChatSummary
  meId: string
  onClose: () => void
  onChanged: () => void
  onLeft: () => void
}

export function ChatInfoDialog({ chat, meId, onClose, onChanged, onLeft }: Props) {
  const [info, setInfo] = useState<Info | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [banned, setBanned] = useState<Array<{ user_id: string; username: string; display_name: string }>>([])
  const [view, setView] = useState<'main' | 'edit' | 'add' | 'banned'>('main')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [openRow, setOpenRow] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [isPublic, setIsPublic] = useState(false)
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Profile[]>([])

  const listRef = useRef<HTMLDivElement>(null)
  const closeRow = useCallback(() => setOpenRow(null), [])
  useOutsideClose(listRef, openRow !== null, closeRow)

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.rpc('chat_info', { _chat: chat.chat_id }),
      supabase.rpc('chat_members_list', { _chat: chat.chat_id }),
    ])
    const row = (a.data as Info[] | null)?.[0]
    if (row) {
      setInfo({ ...row, member_count: Number(row.member_count) })
      setTitle(row.title)
      setDesc(row.description)
      setIsPublic(row.is_public)
    }
    setMembers((b.data ?? []) as Member[])
  }, [chat.chat_id])

  useEffect(() => {
    void load()
  }, [load])

  const isAdmin = info?.my_role === 'owner' || info?.my_role === 'admin'
  const isOwner = info?.my_role === 'owner'

  async function run(fn: () => PromiseLike<{ error: { message?: string } | null }>, after?: () => void | Promise<void>) {
    setError('')
    const { error: e } = await fn()
    if (e) return setError(errText(e))
    await load()
    onChanged()
    await after?.()
  }

  const link = info?.invite_code ? `${window.location.origin}/c/${info.invite_code}` : ''

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link)
      setNote('Ссылка скопирована')
    } catch {
      setNote(link)
    }
    setTimeout(() => setNote(''), 2500)
  }

  useEffect(() => {
    if (view !== 'add' || q.trim().length < 2) {
      setFound([])
      return
    }
    const t = setTimeout(() => {
      void supabase.rpc('search_users', { _q: q.trim() }).then(({ data }) => setFound((data ?? []) as Profile[]))
    }, 300)
    return () => clearTimeout(t)
  }, [q, view])

  async function loadBanned() {
    const { data } = await supabase.rpc('chat_banned_list', { _chat: chat.chat_id })
    setBanned((data ?? []) as typeof banned)
    setView('banned')
  }

  const isChannel = info?.kind === 'channel'
  const noun = isChannel ? 'канал' : 'группу'

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal thread" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>{view === 'edit' ? 'Изменить' : view === 'add' ? 'Добавить участников' : view === 'banned' ? 'Удалённые' : isChannel ? 'О канале' : 'О группе'}</h2>
          <button className="icon-btn" onClick={view === 'main' ? onClose : () => setView('main')} aria-label="Закрыть">
            <Icon name={view === 'main' ? 'close' : 'back'} />
          </button>
        </div>
        {!info && <div className="skeleton" style={{ height: 120 }} />}
        {error && <p className="msg-error">{error}</p>}
        {note && <p className="msg-ok">{note}</p>}

        {info && view === 'main' && (
          <>
            <div className="user-head">
              <Avatar name={info.title} seed={info.chat_id} url={null} />
              <div>
                <b style={{ fontSize: 18 }} className="name-line">
                  <KindIcon kind={info.kind} />
                  <span>{info.title}</span>
                  {info.is_verified && <VerifiedBadge />}
                </b>
                <div className="muted">
                  {info.member_count.toLocaleString('ru-RU')} {isChannel ? 'подписчиков' : 'участников'} · {info.is_public ? 'публичный' : 'приватный'}
                </div>
              </div>
            </div>
            {info.description && <p className="post-body">{info.description}</p>}

            {isAdmin && link && (
              <div className="info-block glass">
                <div className="muted">Ссылка-приглашение</div>
                <div className="link-row">
                  <code>{link}</code>
                  <button className="btn" onClick={() => void copyLink()}>
                    Копировать
                  </button>
                </div>
                <button
                  className="link-btn"
                  onClick={() => {
                    if (window.confirm('Старая ссылка перестанет работать. Продолжить?')) void run(() => supabase.rpc('chat_reset_invite', { _chat: chat.chat_id }))
                  }}
                >
                  Сбросить ссылку
                </button>
              </div>
            )}

            {isAdmin && (
              <div className="row-2">
                <button className="btn" onClick={() => setView('edit')}>
                  Изменить
                </button>
                {!isChannel ? (
                  <button className="btn" onClick={() => setView('add')}>
                    Добавить людей
                  </button>
                ) : (
                  <button className="btn" onClick={() => void loadBanned()}>
                    Удалённые
                  </button>
                )}
              </div>
            )}
            {isAdmin && !isChannel && (
              <button className="btn" onClick={() => void loadBanned()}>
                Удалённые из группы
              </button>
            )}

            <h3 className="sub-h">{isChannel && !isAdmin ? 'Команда канала' : 'Участники'}</h3>
            <div ref={listRef}>
            {members.map((m) => {
              const mine = m.user_id === meId
              const canManage = isAdmin && !mine && m.role !== 'owner' && (isOwner || m.role === 'member')
              return (
                <div key={m.user_id} className="member-row">
                  <Avatar name={m.display_name} seed={m.user_id} url={m.avatar_url} small />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="name-line">
                      <span className="ellipsis">{m.display_name}</span>
                      <Badges userId={m.user_id} verified={m.is_verified} size={14} />
                      {ROLE[m.role] && <span className="role-chip">{ROLE[m.role]}</span>}
                      {!isChannel && !m.can_post && <span className="role-chip warn">не пишет</span>}
                    </div>
                    <div className="muted">@{m.username}</div>
                  </div>
                  {canManage && (
                    <button className="icon-btn" onClick={() => setOpenRow(openRow === m.user_id ? null : m.user_id)} aria-label="Действия">
                      <Icon name="more" />
                    </button>
                  )}
                  {openRow === m.user_id && (
                    <div className="member-actions">
                      {isOwner && (
                        <button
                          onClick={() => void run(() => supabase.rpc('chat_set_role', { _chat: chat.chat_id, _user: m.user_id, _role: m.role === 'admin' ? 'member' : 'admin' }), () => setOpenRow(null))}
                        >
                          {m.role === 'admin' ? 'Снять админа' : 'Сделать админом'}
                        </button>
                      )}
                      {!isChannel && (
                        <button onClick={() => void run(() => supabase.rpc('chat_set_can_post', { _chat: chat.chat_id, _user: m.user_id, _value: !m.can_post }), () => setOpenRow(null))}>
                          {m.can_post ? 'Запретить писать' : 'Разрешить писать'}
                        </button>
                      )}
                      {isOwner && (
                        <button
                          onClick={() => {
                            if (window.confirm(`Передать владение пользователю @${m.username}? Вы станете администратором.`))
                              void run(() => supabase.rpc('chat_transfer_owner', { _chat: chat.chat_id, _user: m.user_id }), () => setOpenRow(null))
                          }}
                        >
                          Передать владение
                        </button>
                      )}
                      <button onClick={() => void run(() => supabase.rpc('chat_remove_member', { _chat: chat.chat_id, _user: m.user_id, _ban: false }), () => setOpenRow(null))}>
                        Удалить
                      </button>
                      <button className="danger" onClick={() => void run(() => supabase.rpc('chat_remove_member', { _chat: chat.chat_id, _user: m.user_id, _ban: true }), () => setOpenRow(null))}>
                        Удалить и заблокировать
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            </div>
            {isChannel && isAdmin && <p className="muted">Показаны первые 500 подписчиков.</p>}

            <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
              {!isOwner ? (
                <button
                  className="btn btn-danger"
                  onClick={() => {
                    if (window.confirm(`Выйти из ${isChannel ? 'канала' : 'группы'}?`))
                      void run(() => supabase.rpc('leave_chat', { _chat: chat.chat_id }), () => {
                        onClose()
                        onLeft()
                      })
                  }}
                >
                  Выйти
                </button>
              ) : (
                <button
                  className="btn btn-danger"
                  onClick={() => {
                    if (window.confirm(`Удалить ${noun} вместе со всеми сообщениями? Это нельзя отменить.`))
                      void run(() => supabase.rpc('chat_delete', { _chat: chat.chat_id }), () => {
                        onClose()
                        onLeft()
                      })
                  }}
                >
                  Удалить {noun}
                </button>
              )}
              <button className="btn" onClick={onClose}>
                Закрыть
              </button>
            </div>
          </>
        )}

        {info && view === 'edit' && (
          <>
            <input className="field" maxLength={64} placeholder="Название" value={title} onChange={(e) => setTitle(e.target.value)} />
            <textarea className="field" rows={3} maxLength={500} placeholder="Описание" value={desc} onChange={(e) => setDesc(e.target.value)} />
            <label className="check">
              <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
              <span>Публичный: можно найти в поиске и вступить без ссылки</span>
            </label>
            <div className="modal-actions">
              <button className="btn" onClick={() => setView('main')}>
                Отмена
              </button>
              <button
                className="btn btn-primary"
                disabled={!title.trim()}
                onClick={() => void run(() => supabase.rpc('chat_update', { _chat: chat.chat_id, _title: title, _description: desc, _is_public: isPublic }), () => setView('main'))}
              >
                Сохранить
              </button>
            </div>
          </>
        )}

        {info && view === 'add' && (
          <>
            <input className="field" autoFocus placeholder="Юзернейм или имя" value={q} onChange={(e) => setQ(e.target.value)} />
            {found.map((u) => (
              <div key={u.id} className="result-item" onClick={() => void run(() => supabase.rpc('chat_add_members', { _chat: chat.chat_id, _users: [u.id] }), () => setNote(`Добавлен(а) @${u.username}`))}>
                <Avatar name={u.display_name} seed={u.id} url={u.avatar_url} small />
                <div>
                  <b>{u.display_name}</b>
                  <div className="muted">@{u.username}</div>
                </div>
              </div>
            ))}
          </>
        )}

        {view === 'banned' && (
          <>
            {banned.length === 0 && <p className="muted">Никого нет.</p>}
            {banned.map((b) => (
              <div key={b.user_id} className="member-row">
                <div style={{ flex: 1 }}>
                  <b>{b.display_name}</b>
                  <div className="muted">@{b.username}</div>
                </div>
                <button
                  className="btn"
                  onClick={() => void run(() => supabase.rpc('chat_unban', { _chat: chat.chat_id, _user: b.user_id }), loadBanned)}
                >
                  Вернуть доступ
                </button>
              </div>
            ))}
          </>
        )}
      </div>
    </Overlay>
  )
}
