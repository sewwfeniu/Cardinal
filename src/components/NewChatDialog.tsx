import { useEffect, useState } from 'react'
import { errText } from '../lib/api'
import { supabase } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { Avatar } from './Avatar'
import { KindIcon } from './KindIcon'
import { Badges, VerifiedBadge } from './VerifiedBadge'
import { Overlay } from './Overlay'
import { Icon } from './Icon'

interface Props {
  onClose: () => void
  onOpened: (chatId: string) => void
}

type Tab = 'people' | 'group' | 'channel' | 'find'

interface PublicChat {
  chat_id: string
  kind: 'group' | 'channel'
  title: string
  description: string
  member_count: number
  is_verified: boolean
  is_member: boolean
}

const TABS: Array<[Tab, string]> = [
  ['people', 'Люди'],
  ['group', 'Группа'],
  ['channel', 'Канал'],
  ['find', 'Поиск'],
]

export function NewChatDialog({ onClose, onOpened }: Props) {
  const [tab, setTab] = useState<Tab>('people')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Profile[]>([])
  const [chats, setChats] = useState<PublicChat[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  // создание
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [isPublic, setIsPublic] = useState(false)
  const [picked, setPicked] = useState<Profile[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2 || tab === 'channel') {
      setResults([])
      setChats([])
      return
    }
    let cancelled = false
    setSearching(true)
    const t = setTimeout(() => {
      const call = tab === 'find' ? supabase.rpc('search_public_chats', { _q: q }) : supabase.rpc('search_users', { _q: q })
      void call.then(({ data, error: e }) => {
        if (cancelled) return
        setSearching(false)
        if (e) return setError('Поиск не удался')
        setError('')
        if (tab === 'find') setChats(((data ?? []) as PublicChat[]).map((c) => ({ ...c, member_count: Number(c.member_count) })))
        else setResults((data ?? []) as Profile[])
      })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [query, tab])

  function switchTab(t: Tab) {
    setTab(t)
    setQuery('')
    setResults([])
    setChats([])
    setError('')
  }

  async function open(user: Profile) {
    const { data, error: e } = await supabase.rpc('start_direct_chat', { _other: user.id })
    if (e || !data) return setError(errText(e, 'Не удалось открыть чат'))
    onOpened(data as string)
  }

  async function create(kind: 'group' | 'channel') {
    setBusy(true)
    setError('')
    const { data, error: e } = await supabase.rpc('create_chat', {
      _kind: kind,
      _title: title,
      _description: desc,
      _is_public: isPublic,
      _members: kind === 'group' ? picked.map((p) => p.id) : [],
    })
    setBusy(false)
    if (e || !data) return setError(errText(e, 'Не удалось создать'))
    onOpened(data as string)
  }

  async function join(c: PublicChat) {
    if (c.is_member) return onOpened(c.chat_id)
    const { data, error: e } = await supabase.rpc('join_public_chat', { _chat: c.chat_id })
    if (e || !data) return setError(errText(e, 'Не удалось вступить'))
    onOpened(data as string)
  }

  const peopleList = (onPick: (u: Profile) => void) =>
    results.map((u) => (
      <div key={u.id} className="result-item" onClick={() => onPick(u)}>
        <Avatar name={u.display_name} seed={u.id} url={u.avatar_url} system={u.is_system} />
        <div>
          <div style={{ fontWeight: 650 }} className="name-line">
            <span className="ellipsis">{u.display_name}</span>
            <Badges userId={u.id} verified={u.is_verified} size={15} />
          </div>
          <div className="muted">@{u.username}</div>
        </div>
      </div>
    ))

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <h2>Новый чат</h2>
        <div className="seg4 glass">
          {TABS.map(([t, label]) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => switchTab(t)}>
              {label}
            </button>
          ))}
        </div>

        {(tab === 'people' || tab === 'find') && (
          <input className="field" autoFocus placeholder={tab === 'find' ? 'Название группы или канала' : 'Юзернейм или имя'} value={query} onChange={(e) => setQuery(e.target.value)} />
        )}

        {(tab === 'group' || tab === 'channel') && (
          <>
            <input className="field" autoFocus maxLength={64} placeholder={tab === 'group' ? 'Название группы' : 'Название канала'} value={title} onChange={(e) => setTitle(e.target.value)} />
            <textarea className="field" rows={2} maxLength={500} placeholder="Описание (необязательно)" value={desc} onChange={(e) => setDesc(e.target.value)} />
            <label className="check">
              <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
              <span>Публичный: его можно найти в поиске. Иначе вход только по ссылке</span>
            </label>
            {tab === 'group' && (
              <>
                {picked.length > 0 && (
                  <div className="chips">
                    {picked.map((p) => (
                      <button key={p.id} className="chip" onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}>
                        {p.display_name} <Icon name="close" size={12} />
                      </button>
                    ))}
                  </div>
                )}
                <input className="field" placeholder="Добавить людей: юзернейм или имя" value={query} onChange={(e) => setQuery(e.target.value)} />
              </>
            )}
            {tab === 'channel' && <p className="muted">Писать в канале будете только вы и назначенные админы. Подписчики вступают по ссылке или через поиск.</p>}
          </>
        )}

        {error && <p className="msg-error">{error}</p>}
        {searching && <p className="muted">Ищем…</p>}
        {!searching && query.trim().length >= 2 && results.length === 0 && chats.length === 0 && !error && tab !== 'channel' && <p className="muted">Ничего не нашли</p>}

        {tab === 'people' && peopleList((u) => void open(u))}
        {tab === 'group' && peopleList((u) => {
          if (!picked.some((p) => p.id === u.id) && picked.length < 100) setPicked([...picked, u])
          setQuery('')
        })}
        {tab === 'find' &&
          chats.map((c) => (
            <div key={c.chat_id} className="result-item" onClick={() => void join(c)}>
              <Avatar name={c.title} seed={c.chat_id} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 650 }} className="name-line">
                  <KindIcon kind={c.kind} />
                  <span className="ellipsis">{c.title}</span>
                  {c.is_verified && <VerifiedBadge size={15} />}
                </div>
                <div className="muted">
                  {c.member_count.toLocaleString('ru-RU')} {c.kind === 'channel' ? 'подписчиков' : 'участников'}
                  {c.is_member ? ' · вы участник' : ''}
                </div>
              </div>
              {!c.is_member && <span className="role-chip">Вступить</span>}
            </div>
          ))}

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Закрыть
          </button>
          {(tab === 'group' || tab === 'channel') && (
            <button className="btn btn-primary" disabled={busy || !title.trim()} aria-busy={busy} onClick={() => void create(tab)}>
              {busy ? 'Создаём…' : tab === 'group' ? 'Создать группу' : 'Создать канал'}
            </button>
          )}
        </div>
      </div>
    </Overlay>
  )
}
