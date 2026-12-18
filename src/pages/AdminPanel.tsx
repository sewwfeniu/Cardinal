import { TrackCover } from '../components/TrackRow'
import { deleteTrack, trackUrl, type Track } from '../lib/music'
import { useCallback, useEffect, useState } from 'react'
import { errText, PERMISSION_LABEL, REASON_LABEL, ROLE_LABEL } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { useStatus } from '../lib/status'
import { supabase } from '../lib/supabase'

type Section = 'reports' | 'users' | 'chats' | 'verification' | 'support' | 'audit' | 'perms'

const SECTION_LABEL: Record<Section, string> = {
  reports: 'Жалобы',
  users: 'Пользователи',
  chats: 'Чаты и каналы',
  verification: 'Верификация',
  support: 'Поддержка',
  audit: 'Журнал',
  perms: 'Права',
}

const DURATIONS: Array<[string, number | null]> = [
  ['1 час', 3600],
  ['24 часа', 86400],
  ['7 дней', 604800],
  ['30 дней', 2592000],
  ['Навсегда', null],
]

export function AdminPanel() {
  const { can } = useStatus()
  const sections: Section[] = [
    ...(can('view_reports') ? (['reports'] as const) : []),
    ...(can('view_users') ? (['users'] as const) : []),
    ...(can('set_verified') ? (['chats'] as const) : []),
    ...(can('review_verification') ? (['verification'] as const) : []),
    ...(can('manage_support') ? (['support'] as const) : []),
    ...(can('view_audit') ? (['audit'] as const) : []),
    ...(can('manage_permissions') ? (['perms'] as const) : []),
  ]
  const [section, setSection] = useState<Section | null>(null)
  const current = section && sections.includes(section) ? section : (sections[0] ?? null)

  return (
    <section className="glass tab-page">
      <header className="tab-head">
        <h1>Модерация</h1>
      </header>
      {current === null ? (
        <div className="empty">Для вашей роли нет доступных разделов</div>
      ) : (
        <>
          <div className="admin-tabs">
            {sections.map((s) => (
              <button key={s} className={`admin-tab${s === current ? ' on' : ''}`} onClick={() => setSection(s)}>
                {SECTION_LABEL[s]}
              </button>
            ))}
          </div>
          <div className="admin-body">
            {current === 'reports' && <ReportsSection />}
            {current === 'users' && <UsersSection />}
            {current === 'chats' && <ChatsSection />}
            {current === 'verification' && <VerificationSection />}
            {current === 'support' && <SupportSection />}
            {current === 'audit' && <AuditSection />}
            {current === 'perms' && <PermsSection />}
          </div>
        </>
      )}
    </section>
  )
}

/* ---------- Санкция ---------- */

function SanctionForm({ userId, onDone }: { userId: string; onDone: () => void }) {
  const { can } = useStatus()
  const kinds = [
    ...(can('sanction_mute') ? [['mute', 'Запрет писать (мут)']] : []),
    ...(can('sanction_freeze') ? [['freeze', 'Заморозка']] : []),
    ...(can('sanction_ban') ? [['ban', 'Бан']] : []),
  ] as Array<[string, string]>
  const [kind, setKind] = useState(kinds[0]?.[0] ?? 'mute')
  const [duration, setDuration] = useState<string>('86400')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState(false)

  if (kinds.length === 0) return <p className="muted">У вас нет права применять санкции.</p>

  async function apply() {
    setBusy(true)
    setError('')
    setOk(false)
    const { error: e } = await supabase.rpc('apply_sanction', {
      _user: userId,
      _kind: kind,
      _reason: reason,
      _seconds: duration === 'null' ? null : Number(duration),
    })
    setBusy(false)
    if (e) return setError(errText(e))
    setOk(true)
    setReason('')
    onDone()
  }

  return (
    <div className="admin-form">
      <div className="row-2">
        <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>
          {kinds.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select className="field" value={duration} onChange={(e) => setDuration(e.target.value)}>
          {DURATIONS.map(([l, v]) => (
            <option key={l} value={String(v)}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <input className="field" placeholder="Причина (увидит пользователь)" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      {error && <p className="msg-error">{error}</p>}
      {ok && <p className="msg-ok">Санкция применена, пользователь уведомлён.</p>}
      <button className="btn btn-primary" disabled={busy || reason.trim().length < 3} aria-busy={busy} onClick={() => void apply()}>
        Применить
      </button>
    </div>
  )
}

/* ---------- Жалобы ---------- */

interface ReportRow {
  id: number
  created_at: string
  reporter_username: string
  target_type: string
  target_id: string
  target_user: string | null
  target_username: string | null
  reason: string
  details: string
  snapshot: string
  status: string
  resolution_note: string | null
}

function ReportsSection() {
  const { can } = useStatus()
  const [status, setStatus] = useState<'open' | 'resolved' | 'dismissed'>('open')
  const [rows, setRows] = useState<ReportRow[] | null>(null)
  const [error, setError] = useState('')
  const [sanctionFor, setSanctionFor] = useState<number | null>(null)
  const [notes, setNotes] = useState<Record<number, string>>({})

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_list_reports', { _status: status })
    if (e) setError(errText(e))
    else {
      setError('')
      setRows((data ?? []) as ReportRow[])
    }
  }, [status])

  useEffect(() => {
    setRows(null)
    void load()
  }, [load])

  async function resolve(id: number, st: 'resolved' | 'dismissed') {
    const { error: e } = await supabase.rpc('admin_resolve_report', { _id: id, _status: st, _note: notes[id] ?? null })
    if (e) setError(errText(e))
    else await load()
  }

  async function deleteTrackFor(r: ReportRow) {
    if (!window.confirm('Удалить трек из каталога у всех?')) return
    try {
      await deleteTrack({ id: r.target_id, cover_path: null })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка')
    }
  }

  async function deleteContent(r: ReportRow) {
    const reason = window.prompt('Причина удаления (увидит автор):', REASON_LABEL[r.reason] ?? '')
    if (!reason || reason.trim().length < 3) return
    const { error: e } = await supabase.rpc('admin_delete_content', { _type: r.target_type, _id: Number(r.target_id), _reason: reason.trim() })
    if (e) setError(errText(e))
    else await load()
  }

  return (
    <>
      <div className="seg glass">
        {(['open', 'resolved', 'dismissed'] as const).map((s) => (
          <button key={s} className={status === s ? 'on' : ''} onClick={() => setStatus(s)} style={{ fontSize: 13 }}>
            {s === 'open' ? 'Открытые' : s === 'resolved' ? 'Решённые' : 'Отклонённые'}
          </button>
        ))}
      </div>
      {error && <p className="msg-error">{error}</p>}
      {rows === null && !error && <p className="muted">Загрузка…</p>}
      {rows?.length === 0 && <p className="muted">Пусто</p>}
      {rows?.map((r) => (
        <div key={r.id} className="admin-card glass">
          <div className="ticket-head">
            <b>
              #{r.id} · {REASON_LABEL[r.reason] ?? r.reason}
            </b>
            <span className="muted">{formatDateTime(r.created_at)}</span>
          </div>
          <div className="muted">
            От @{r.reporter_username} на {({ user: 'пользователя', message: 'сообщение', post: 'публикацию', comment: 'комментарий', track: 'трек' } as Record<string, string>)[r.target_type] ?? r.target_type}{' '}
            {r.target_username ? `@${r.target_username}` : ''}
          </div>
          {r.snapshot && <blockquote className="quote">{r.snapshot}</blockquote>}
          {r.details && <div>Комментарий: {r.details}</div>}
          {r.resolution_note && <div className="muted">Решение: {r.resolution_note}</div>}
          {r.status === 'open' && (
            <>
              {can('resolve_reports') && (
                <>
                  <input
                    className="field"
                    placeholder="Заметка к решению (необязательно)"
                    value={notes[r.id] ?? ''}
                    onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })}
                  />
                  <div className="row-2">
                    <button className="btn" onClick={() => void resolve(r.id, 'dismissed')}>
                      Нарушений нет
                    </button>
                    <button className="btn btn-primary" onClick={() => void resolve(r.id, 'resolved')}>
                      Меры приняты
                    </button>
                  </div>
                </>
              )}
              {(r.target_type === 'post' || r.target_type === 'comment') && can('delete_content') && (
                <button className="btn btn-danger" onClick={() => void deleteContent(r)}>
                  Удалить {r.target_type === 'post' ? 'публикацию' : 'комментарий'}
                </button>
              )}
              {r.target_type === 'track' && (
                <button className="btn btn-danger" onClick={() => void deleteTrackFor(r)}>
                  Удалить трек
                </button>
              )}
              {r.target_user && (
                <button className="btn" onClick={() => setSanctionFor(sanctionFor === r.id ? null : r.id)}>
                  {sanctionFor === r.id ? 'Скрыть форму' : 'Наказать нарушителя…'}
                </button>
              )}
              {sanctionFor === r.id && r.target_user && <SanctionForm userId={r.target_user} onDone={() => undefined} />}
            </>
          )}
        </div>
      ))}
    </>
  )
}

/* ---------- Пользователи ---------- */

interface UserRow {
  id: string
  username: string
  display_name: string
  created_at: string
  is_verified: boolean
  stars: number
  crest: number
  staff_role: string | null
  banned: boolean
  muted: boolean
  frozen: boolean
}

interface SanctionRow {
  id: number
  kind: string
  reason: string
  created_at: string
  expires_at: string | null
  revoked_at: string | null
}

function UsersSection() {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<UserRow[]>([])
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)

  const search = useCallback(async () => {
    if (q.trim().length < 2) {
      setRows([])
      return
    }
    const { data, error: e } = await supabase.rpc('admin_search_users', { _q: q })
    if (e) setError(errText(e))
    else {
      setError('')
      setRows((data ?? []) as UserRow[])
    }
  }, [q])

  useEffect(() => {
    const t = setTimeout(() => void search(), 350)
    return () => clearTimeout(t)
  }, [search])

  return (
    <>
      <input className="field" placeholder="@юзернейм, имя или ID" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <p className="msg-error">{error}</p>}
      {rows.map((u) => (
        <div key={u.id} className="admin-card glass">
          <button className="user-row" onClick={() => setOpenId(openId === u.id ? null : u.id)}>
            <span>
              <b>{u.display_name}</b> <span className="muted">@{u.username}</span>
            </span>
            <span className="chips">
              {u.staff_role && <span className="chip">{ROLE_LABEL[u.staff_role]}</span>}
              {u.is_verified && <span className="chip">галочка</span>}
              {u.banned && <span className="chip bad">бан</span>}
              {u.muted && <span className="chip bad">мут</span>}
              {u.frozen && <span className="chip bad">заморозка</span>}
            </span>
          </button>
          {openId === u.id && <UserCard user={u} onChanged={() => void search()} />}
        </div>
      ))}
    </>
  )
}

function UserCard({ user, onChanged }: { user: UserRow; onChanged: () => void }) {
  const { can } = useStatus()
  const [sanctions, setSanctions] = useState<SanctionRow[]>([])
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('admin_user_sanctions', { _user: user.id })
    setSanctions((data ?? []) as SanctionRow[])
  }, [user.id])

  useEffect(() => {
    void load()
  }, [load])

  function after(message?: string) {
    setError('')
    if (message) setInfo(message)
    void load()
    onChanged()
  }

  async function lift(id: number) {
    const { error: e } = await supabase.rpc('lift_sanction', { _id: id, _note: null })
    if (e) setError(errText(e))
    else after('Санкция снята')
  }

  async function toggleVerified() {
    const { error: e } = await supabase.rpc('admin_set_verified', { _user: user.id, _value: !user.is_verified })
    if (e) setError(errText(e))
    else after(user.is_verified ? 'Галочка снята' : 'Галочка выдана')
  }

  const now = Date.now()
  return (
    <div className="admin-user">
      <div className="muted">
        ID: {user.id}
        <br />
        Регистрация: {formatDateTime(user.created_at)}
        <br />
        Баланс: {Number(user.stars).toLocaleString('ru-RU')} звёзд · {Number(user.crest).toLocaleString('ru-RU')} crest
      </div>

      {can('set_verified') && (
        <button className="btn" onClick={() => void toggleVerified()}>
          {user.is_verified ? 'Снять галочку' : 'Выдать галочку'}
        </button>
      )}

      <h4 className="section-title">История санкций</h4>
      {sanctions.length === 0 && <p className="muted">Санкций не было</p>}
      {sanctions.map((s) => {
        const active = !s.revoked_at && (!s.expires_at || Date.parse(s.expires_at) > now)
        return (
          <div key={s.id} className="sanction-row">
            <div>
              <b>{s.kind === 'ban' ? 'Бан' : s.kind === 'mute' ? 'Мут' : 'Заморозка'}</b>{' '}
              <span className={active ? 'chip bad' : 'chip'}>{active ? 'действует' : s.revoked_at ? 'снята' : 'истекла'}</span>
              <div className="muted">
                {s.reason} · {formatDateTime(s.created_at)} → {s.expires_at ? formatDateTime(s.expires_at) : 'навсегда'}
              </div>
            </div>
            {active && can('lift_sanction') && (
              <button className="btn" onClick={() => void lift(s.id)}>
                Снять
              </button>
            )}
          </div>
        )
      })}

      <h4 className="section-title">Новая санкция</h4>
      <SanctionForm userId={user.id} onDone={() => after()} />

      {can('manage_usernames') && <AssignCollectible userId={user.id} onDone={after} />}
      {can('grant_currency') && <GrantCurrency userId={user.id} onDone={after} />}
      {can('manage_roles') && <StaffRole userId={user.id} current={user.staff_role} onDone={after} />}

      {error && <p className="msg-error">{error}</p>}
      {info && <p className="msg-ok">{info}</p>}
    </div>
  )
}

function AssignCollectible({ userId, onDone }: { userId: string; onDone: (m?: string) => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  async function assign() {
    const { error: e } = await supabase.rpc('admin_assign_collectible', { _username: name, _owner: userId, _price: null })
    if (e) setError(errText(e))
    else {
      setError('')
      setName('')
      onDone(`Коллекционный @${name} закреплён за пользователем`)
    }
  }
  return (
    <>
      <h4 className="section-title">Коллекционный юзернейм</h4>
      <div className="row-2">
        <input className="field" placeholder="юзернейм без @" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} />
        <button className="btn" disabled={name.length < 3} onClick={() => void assign()}>
          Закрепить
        </button>
      </div>
      {error && <p className="msg-error">{error}</p>}
    </>
  )
}

function GrantCurrency({ userId, onDone }: { userId: string; onDone: (m?: string) => void }) {
  const [currency, setCurrency] = useState<'stars' | 'crest'>('stars')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  async function grant() {
    const n = Number(amount.replace(',', '.'))
    if (!Number.isFinite(n) || n === 0) return setError('Введите сумму (отрицательная — списание)')
    const { error: e } = await supabase.rpc('admin_grant_currency', { _user: userId, _currency: currency, _amount: n, _note: note || null })
    if (e) return setError(errText(e))
    setError('')
    setAmount('')
    setNote('')
    onDone(`${n > 0 ? 'Выдано' : 'Списано'}: ${Math.abs(n)} ${currency === 'stars' ? 'звёзд' : 'crest'}`)
  }
  return (
    <>
      <h4 className="section-title">Выдать или списать валюту</h4>
      <div className="row-2">
        <select className="field" value={currency} onChange={(e) => setCurrency(e.target.value as 'stars' | 'crest')}>
          <option value="stars">Звёзды</option>
          <option value="crest">Crest</option>
        </select>
        <input className="field" inputMode="decimal" placeholder="Сумма" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <input className="field" placeholder="Заметка (попадёт в историю пользователя)" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      <button className="btn btn-primary" onClick={() => void grant()}>
        Выполнить
      </button>
      {error && <p className="msg-error">{error}</p>}
    </>
  )
}

function StaffRole({ userId, current, onDone }: { userId: string; current: string | null; onDone: (m?: string) => void }) {
  const [role, setRole] = useState(current === 'creator' ? '' : (current ?? ''))
  const [error, setError] = useState('')
  if (current === 'creator') return null
  async function save() {
    const { error: e } = await supabase.rpc('admin_set_staff_role', { _user: userId, _role: role || null })
    if (e) setError(errText(e))
    else {
      setError('')
      onDone('Роль обновлена')
    }
  }
  return (
    <>
      <h4 className="section-title">Роль в команде</h4>
      <div className="row-2">
        <select className="field" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Обычный пользователь</option>
          <option value="moderator">Модератор</option>
          <option value="admin">Администратор</option>
        </select>
        <button className="btn" onClick={() => void save()}>
          Сохранить
        </button>
      </div>
      {error && <p className="msg-error">{error}</p>}
    </>
  )
}

/* ---------- Верификация ---------- */

interface VerRow {
  id: number
  created_at: string
  user_id: string
  username: string
  display_name: string
  note: string
}

function VerificationSection() {
  const [rows, setRows] = useState<VerRow[] | null>(null)
  const [error, setError] = useState('')
  const [notes, setNotes] = useState<Record<number, string>>({})

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_list_verification', { _status: 'pending' })
    if (e) setError(errText(e))
    else setRows((data ?? []) as VerRow[])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function decide(id: number, approve: boolean) {
    const { error: e } = await supabase.rpc('admin_decide_verification', { _id: id, _approve: approve, _note: notes[id] ?? null })
    if (e) setError(errText(e))
    else await load()
  }

  return (
    <>
      {error && <p className="msg-error">{error}</p>}
      {rows === null && !error && <p className="muted">Загрузка…</p>}
      {rows?.length === 0 && <p className="muted">Новых заявок нет</p>}
      {rows?.map((r) => (
        <div key={r.id} className="admin-card glass">
          <div className="ticket-head">
            <b>
              {r.display_name} <span className="muted">@{r.username}</span>
            </b>
            <span className="muted">{formatDateTime(r.created_at)}</span>
          </div>
          <blockquote className="quote">{r.note}</blockquote>
          <input
            className="field"
            placeholder="Комментарий (при отказе увидит пользователь)"
            value={notes[r.id] ?? ''}
            onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })}
          />
          <div className="row-2">
            <button className="btn" onClick={() => void decide(r.id, false)}>
              Отклонить
            </button>
            <button className="btn btn-primary" onClick={() => void decide(r.id, true)}>
              Подтвердить
            </button>
          </div>
        </div>
      ))}
    </>
  )
}

/* ---------- Поддержка ---------- */

interface TicketRow {
  id: number
  created_at: string
  username: string
  subject: string
  body: string
}

interface InboxRow {
  user_id: string
  username: string
  display_name: string
  last_body: string
  last_at: string
  waiting: boolean
}
interface ThreadRow {
  id: number
  from_support: boolean
  body: string
  created_at: string
}

interface QueueTrack {
  id: string
  owner_username: string
  owner_name: string
  title: string
  artist: string
  description: string | null
  cover_path: string | null
  path: string
  duration: number
  lyrics: string | null
  submitted_at: string
}

/** Заявки на выпуск треков: принять (сразу попадает в каталог и поиск) или отклонить с причиной */
function MusicModeration() {
  const [rows, setRows] = useState<QueueTrack[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_music_queue')
    if (e) setError(errText(e))
    else setRows((data ?? []) as QueueTrack[])
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function decide(t: QueueTrack, approve: boolean) {
    let reason: string | null = null
    if (!approve) {
      reason = window.prompt('Причина отказа (её увидит автор):')
      if (reason === null) return
      if (reason.trim().length < 3) return setError('Укажите причину отказа')
    }
    setBusy(t.id)
    setError('')
    const { error: e } = await supabase.rpc('admin_music_decide', { _id: t.id, _approve: approve, _reason: reason })
    setBusy(null)
    if (e) return setError(errText(e))
    await load()
  }

  return (
    <>
      <h3 className="section-title">Музыка: заявки на выпуск{rows && rows.length > 0 ? ` (${rows.length})` : ''}</h3>
      {error && <p className="msg-error">{error}</p>}
      {rows?.length === 0 && <p className="muted">Заявок нет</p>}
      {rows?.map((t) => (
        <div key={t.id} className="mod-track">
          <TrackCover track={{ id: t.id, cover_path: t.cover_path } as Track} size={56} />
          <div className="track-text">
            <b>{t.title}</b>
            <span className="muted small">
              {t.artist} · загрузил {t.owner_name} (@{t.owner_username})
            </span>
            {t.description && <span className="small">{t.description}</span>}
            {t.lyrics && <details className="small"><summary>Текст песни</summary><pre className="lyrics">{t.lyrics}</pre></details>}
          </div>
          <audio controls preload="none" src={trackUrl(t.path)} />
          <button className="btn btn-primary" disabled={busy === t.id} onClick={() => void decide(t, true)}>
            Принять
          </button>
          <button className="btn" disabled={busy === t.id} onClick={() => void decide(t, false)}>
            Отклонить
          </button>
        </div>
      ))}
    </>
  )
}

function SupportChats() {
  const [rows, setRows] = useState<InboxRow[] | null>(null)
  const [open, setOpen] = useState<InboxRow | null>(null)
  const [thread, setThread] = useState<ThreadRow[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const loadInbox = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('support_inbox')
    if (e) setError(errText(e))
    else setRows((data ?? []) as InboxRow[])
  }, [])
  const loadThread = useCallback(async (u: InboxRow) => {
    const { data, error: e } = await supabase.rpc('support_thread', { _user: u.user_id })
    if (e) setError(errText(e))
    else setThread(((data ?? []) as ThreadRow[]).slice().reverse())
  }, [])

  useEffect(() => {
    void loadInbox()
    const t = setInterval(() => void loadInbox(), 20_000)
    return () => clearInterval(t)
  }, [loadInbox])
  useEffect(() => {
    if (open) void loadThread(open)
  }, [open, loadThread])

  async function send() {
    if (!open || !text.trim()) return
    setBusy(true)
    const { error: e } = await supabase.rpc('support_reply', { _user: open.user_id, _text: text })
    setBusy(false)
    if (e) return setError(errText(e))
    setError('')
    setText('')
    await Promise.all([loadThread(open), loadInbox()])
  }

  return (
    <>
      <h3 className="section-title">Чаты с @support</h3>
      {error && <p className="msg-error">{error}</p>}
      {rows === null && !error && <p className="muted">Загрузка…</p>}
      {rows?.length === 0 && <p className="muted">Обращений в чате пока нет</p>}
      {!open &&
        rows?.map((r) => (
          <button key={r.user_id} className="admin-card glass" style={{ textAlign: 'left' }} onClick={() => setOpen(r)}>
            <div className="ticket-head">
              <b>
                {r.display_name} <span className="muted">@{r.username}</span>
              </b>
              {r.waiting && <span className="role-chip">ждёт ответа</span>}
            </div>
            <div className="muted ellipsis">{r.last_body}</div>
          </button>
        ))}
      {open && (
        <div className="admin-card glass">
          <div className="ticket-head">
            <b>
              {open.display_name} <span className="muted">@{open.username}</span>
            </b>
            <button className="btn btn-ghost" onClick={() => { setOpen(null); void loadInbox() }}>
              К списку
            </button>
          </div>
          <div className="support-thread">
            {thread.map((m) => (
              <div key={m.id} className={`support-msg${m.from_support ? ' ours' : ''}`}>
                {m.body}
                <span className="muted small"> {formatDateTime(m.created_at)}</span>
              </div>
            ))}
          </div>
          <textarea className="field" rows={2} placeholder="Ответ (уйдёт от имени @support)" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn btn-primary" disabled={busy || !text.trim()} aria-busy={busy} onClick={() => void send()}>
            Отправить
          </button>
        </div>
      )}
    </>
  )
}

function SupportSection() {
  const [rows, setRows] = useState<TicketRow[] | null>(null)
  const [error, setError] = useState('')
  const [replies, setReplies] = useState<Record<number, string>>({})

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_list_tickets', { _status: 'open' })
    if (e) setError(errText(e))
    else setRows((data ?? []) as TicketRow[])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function reply(id: number) {
    const { error: e } = await supabase.rpc('admin_close_ticket', { _id: id, _reply: replies[id] ?? '' })
    if (e) setError(errText(e))
    else {
      setError('')
      await load()
    }
  }

  return (
    <>
      <MusicModeration />
      <SupportChats />
      <h3 className="section-title">Обращения из форм (в том числе обжалование блокировок)</h3>
      {error && <p className="msg-error">{error}</p>}
      {rows === null && !error && <p className="muted">Загрузка…</p>}
      {rows?.length === 0 && <p className="muted">Открытых обращений нет</p>}
      {rows?.map((t) => (
        <div key={t.id} className="admin-card glass">
          <div className="ticket-head">
            <b>{t.subject}</b>
            <span className="muted">{formatDateTime(t.created_at)}</span>
          </div>
          <div className="muted">от @{t.username}</div>
          <blockquote className="quote">{t.body}</blockquote>
          <textarea
            className="field"
            rows={2}
            placeholder="Ответ пользователю (придёт от бота Cardinal)"
            value={replies[t.id] ?? ''}
            onChange={(e) => setReplies({ ...replies, [t.id]: e.target.value })}
          />
          <button className="btn btn-primary" onClick={() => void reply(t.id)}>
            Ответить и закрыть
          </button>
        </div>
      ))}
    </>
  )
}

/* ---------- Журнал ---------- */

interface AuditRow {
  id: number
  created_at: string
  actor_username: string | null
  action: string
  target_username: string | null
  details: Record<string, unknown>
}

function AuditSection() {
  const [rows, setRows] = useState<AuditRow[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    void supabase.rpc('admin_list_audit', { _limit: 200 }).then(({ data, error: e }) => {
      if (e) setError(errText(e))
      else setRows((data ?? []) as AuditRow[])
    })
  }, [])

  return (
    <>
      {error && <p className="msg-error">{error}</p>}
      {rows === null && !error && <p className="muted">Загрузка…</p>}
      {rows?.map((r) => (
        <div key={r.id} className="audit-row">
          <div>
            <b>{r.action}</b> · @{r.actor_username ?? '—'}
            {r.target_username ? ` → @${r.target_username}` : ''}
          </div>
          <div className="muted">
            {formatDateTime(r.created_at)} · {JSON.stringify(r.details)}
          </div>
        </div>
      ))}
    </>
  )
}

/* ---------- Права ролей (только создатель) ---------- */

function PermsSection() {
  const [granted, setGranted] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_role_permissions')
    if (e) setError(errText(e))
    else setGranted(new Set(((data ?? []) as Array<{ role: string; permission: string }>).map((r) => `${r.role}:${r.permission}`)))
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function toggle(role: string, permission: string, allowed: boolean) {
    const { error: e } = await supabase.rpc('admin_set_role_permission', { _role: role, _permission: permission, _allowed: allowed })
    if (e) setError(errText(e))
    else {
      setError('')
      await load()
    }
  }

  return (
    <>
      <p className="muted">
        Создатель может всё всегда. Здесь настраивается, что разрешено администраторам и модераторам. Выдача валюты и управление
        ролями доступны только создателю.
      </p>
      {error && <p className="msg-error">{error}</p>}
      <div className="perm-table">
        <div className="perm-row perm-head">
          <span />
          <span>Админ</span>
          <span>Модератор</span>
        </div>
        {Object.entries(PERMISSION_LABEL).map(([perm, label]) => (
          <div key={perm} className="perm-row">
            <span>{label}</span>
            {(['admin', 'moderator'] as const).map((role) => (
              <input
                key={role}
                type="checkbox"
                checked={granted.has(`${role}:${perm}`)}
                onChange={(e) => void toggle(role, perm, e.target.checked)}
              />
            ))}
          </div>
        ))}
      </div>
    </>
  )
}


/* ---------- Галочка для групп и каналов ---------- */

interface ChatRow {
  chat_id: string
  kind: 'group' | 'channel'
  title: string
  is_verified: boolean
  member_count: number
}

function ChatsSection() {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<ChatRow[] | null>(null)
  const [error, setError] = useState('')

  const search = useCallback(async () => {
    if (q.trim().length < 2) return setRows(null)
    const { data, error: e } = await supabase.rpc('admin_find_chat', { _code: q })
    if (e) setError(errText(e))
    else {
      setError('')
      setRows((data ?? []) as ChatRow[])
    }
  }, [q])

  async function toggle(r: ChatRow) {
    const { error: e } = await supabase.rpc('admin_set_chat_verified', { _chat: r.chat_id, _value: !r.is_verified })
    if (e) setError(errText(e))
    else await search()
  }

  return (
    <>
      <p className="muted">Найдите группу или канал по названию или по коду из ссылки-приглашения и выдайте или снимите галочку.</p>
      <div className="row-2" style={{ gridTemplateColumns: '1fr auto' }}>
        <input className="field" placeholder="Название или код приглашения" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void search()} />
        <button className="btn btn-primary" onClick={() => void search()}>
          Найти
        </button>
      </div>
      {error && <p className="msg-error">{error}</p>}
      {rows?.length === 0 && <p className="muted">Ничего не найдено</p>}
      {rows?.map((r) => (
        <div key={r.chat_id} className="admin-card glass">
          <div className="ticket-head">
            <b>{r.title}</b>
            <span className="muted">
              {r.kind === 'channel' ? 'канал' : 'группа'} · {Number(r.member_count).toLocaleString('ru-RU')}
            </span>
          </div>
          <button className={`btn ${r.is_verified ? '' : 'btn-primary'}`} onClick={() => void toggle(r)}>
            {r.is_verified ? 'Снять галочку' : 'Выдать галочку'}
          </button>
        </div>
      ))}
    </>
  )
}
