import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { errText, USERNAME_HELP } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { supabase } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { Avatar } from './Avatar'
import { SupportDialog } from './SupportDialog'
import { UsernameField } from './UsernameField'
import { Overlay } from './Overlay'
import { Icon } from './Icon'

type View = 'main' | 'profile' | 'username' | 'privacy' | 'blocked' | 'verification' | 'about'

const TITLES: Record<View, string> = {
  main: 'Настройки',
  profile: 'Имя и о себе',
  username: 'Юзернейм',
  privacy: 'Конфиденциальность',
  blocked: 'Заблокированные',
  verification: 'Верификация',
  about: 'О приложении',
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { profile, session, updateProfile, refreshProfile, signOut } = useAuth()
  const [view, setView] = useState<View>('main')
  const [support, setSupport] = useState(false)
  if (!profile) return null

  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal settings" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="settings-head">
          {view !== 'main' ? (
            <button className="btn btn-icon btn-ghost" onClick={() => setView('main')} aria-label="Назад">
              <Icon name="back" />
            </button>
          ) : (
            <span style={{ width: 40 }} />
          )}
          <h2>{TITLES[view]}</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>

        {view === 'main' && (
          <>
            <div className="settings-me">
              <Avatar name={profile.display_name} seed={profile.id} url={profile.avatar_url} />
              <div>
                <div style={{ fontWeight: 700 }}>{profile.display_name}</div>
                <div className="muted">@{profile.username}</div>
                <div className="muted">{session?.user.email}</div>
              </div>
            </div>
            <div className="menu-list">
              <MenuItem label="Имя и о себе" onClick={() => setView('profile')} />
              <MenuItem label="Юзернейм" value={`@${profile.username}`} onClick={() => setView('username')} />
              <MenuItem label="Конфиденциальность" onClick={() => setView('privacy')} />
              <MenuItem label="Заблокированные" onClick={() => setView('blocked')} />
              <MenuItem label="Верификация" value={profile.is_verified ? 'Подтверждён' : undefined} onClick={() => setView('verification')} />
              <MenuItem label="Поддержка" onClick={() => setSupport(true)} />
              <MenuItem label="О приложении" onClick={() => setView('about')} />
            </div>
            <button className="btn danger-text" onClick={() => void signOut()}>
              Выйти из аккаунта
            </button>
          </>
        )}

        {view === 'profile' && <ProfileEdit profile={profile} onSave={updateProfile} onDone={() => setView('main')} />}
        {view === 'username' && <UsernameEdit current={profile.username} onDone={() => { void refreshProfile(); setView('main') }} />}
        {view === 'privacy' && <PrivacyView />}
        {view === 'blocked' && <BlockedView />}
        {view === 'verification' && <VerificationView verified={profile.is_verified} />}
        {view === 'about' && (
          <div className="muted" style={{ lineHeight: 1.6 }}>
            <p>Cardinal — мессенджер и соцсеть.</p>
            <p>
              В Cardinal с {new Date(profile.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}
            </p>
            <p>
              <a href="/terms" target="_blank" rel="noreferrer">
                Условия использования
              </a>
            </p>
          </div>
        )}
      </div>
      {support && <SupportDialog onClose={() => setSupport(false)} />}
    </Overlay>
  )
}

function MenuItem({ label, value, onClick }: { label: string; value?: string; onClick: () => void }) {
  return (
    <button className="menu-item" onClick={onClick}>
      <span>{label}</span>
      <span className="menu-value">
        {value}
        <span className="chev">›</span>
      </span>
    </button>
  )
}

function ProfileEdit({
  profile,
  onSave,
  onDone,
}: {
  profile: Profile
  onSave: (p: { display_name: string; bio: string }) => Promise<string | null>
  onDone: () => void
}) {
  const [name, setName] = useState(profile.display_name)
  const [bio, setBio] = useState(profile.bio)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (!name.trim()) return setError('Имя не может быть пустым')
    setBusy(true)
    setError('')
    const err = await onSave({ display_name: name.trim(), bio: bio.trim() })
    setBusy(false)
    if (err) setError(err)
    else onDone()
  }

  return (
    <>
      <input className="field" placeholder="Имя" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
      <textarea className="field" rows={3} placeholder="О себе" maxLength={280} value={bio} onChange={(e) => setBio(e.target.value)} />
      {error && <p className="msg-error">{error}</p>}
      <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void save()}>
        Сохранить
      </button>
    </>
  )
}

function UsernameEdit({ current, onDone }: { current: string; onDone: () => void }) {
  const [value, setValue] = useState(current)
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('set_username', { _u: value })
    setBusy(false)
    if (e) {
      const code = Object.keys(USERNAME_HELP).concat('rate_limited').find((k) => e.message.includes(k))
      return setError(code === 'rate_limited' ? 'Не более 3 смен юзернейма в сутки' : code ? USERNAME_HELP[code] : errText(e))
    }
    onDone()
  }

  return (
    <>
      <UsernameField value={value} onChange={setValue} onValidity={setOk} autoFocus />
      <p className="hint">Старый юзернейм 7 дней недоступен другим. Не более 3 смен в сутки.</p>
      {error && <p className="msg-error">{error}</p>}
      <button className="btn btn-primary" disabled={busy || !ok || value === current} aria-busy={busy} onClick={() => void save()}>
        Сменить юзернейм
      </button>
    </>
  )
}

function PrivacyView() {
  const [visible, setVisible] = useState<boolean | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    void supabase.rpc('my_presence_visible').then(({ data }) => setVisible(data === null ? true : Boolean(data)))
  }, [])

  async function toggle() {
    if (visible === null) return
    const next = !visible
    setVisible(next)
    const { error: e } = await supabase.rpc('set_presence_visible', { _visible: next })
    if (e) {
      setVisible(!next)
      setError(errText(e))
    }
  }

  return (
    <>
      <label className="switch-row">
        <span>
          <b>Показывать, когда я в сети</b>
          <span className="muted block">Если выключить, вы тоже не увидите чужое время визита. Другие увидят «был(а) недавно»</span>
        </span>
        <input type="checkbox" checked={visible ?? true} disabled={visible === null} onChange={() => void toggle()} />
      </label>
      {error && <p className="msg-error">{error}</p>}
    </>
  )
}

function BlockedView() {
  const [list, setList] = useState<Profile[] | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('my_blocks')
    if (e) setError(errText(e))
    else setList((data ?? []) as Profile[])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function unblock(id: string) {
    const { error: e } = await supabase.rpc('unblock_user', { _uid: id })
    if (e) setError(errText(e))
    else await load()
  }

  if (list === null) return <p className="muted">Загрузка…</p>
  return (
    <>
      {list.length === 0 && <p className="muted">Вы никого не блокировали.</p>}
      {list.map((u) => (
        <div key={u.id} className="result-item" style={{ cursor: 'default' }}>
          <Avatar name={u.display_name} seed={u.id} url={u.avatar_url} small />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 650 }}>{u.display_name}</div>
            <div className="muted">@{u.username}</div>
          </div>
          <button className="btn" onClick={() => void unblock(u.id)}>
            Разблокировать
          </button>
        </div>
      ))}
      {error && <p className="msg-error">{error}</p>}
    </>
  )
}

interface VReq {
  id: number
  status: 'pending' | 'approved' | 'rejected'
  decision_note: string | null
  created_at: string
}

function VerificationView({ verified }: { verified: boolean }) {
  const [note, setNote] = useState('')
  const [reqs, setReqs] = useState<VReq[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('verification_requests').select('*').order('id', { ascending: false }).limit(5)
    setReqs((data ?? []) as VReq[])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const pending = reqs.some((r) => r.status === 'pending')

  async function send() {
    if (note.trim().length < 10) return setError('Опишите подробнее: кто вы и чем подтверждается (минимум 10 символов)')
    setBusy(true)
    setError('')
    setInfo('')
    const { error: e } = await supabase.rpc('request_verification', { _note: note })
    setBusy(false)
    if (e) return setError(errText(e))
    setNote('')
    setInfo('Заявка отправлена. Результат придёт от бота Cardinal.')
    await load()
  }

  return (
    <>
      {verified ? (
        <p className="msg-ok">Ваш аккаунт подтверждён. Рядом с именем отображается галочка.</p>
      ) : (
        <>
          <p className="muted">
            Галочка показывает, что аккаунт принадлежит настоящему человеку, бренду или проекту. Расскажите, кто вы, и приложите
            ссылки, подтверждающие это.
          </p>
          {!pending && (
            <>
              <textarea
                className="field"
                rows={4}
                maxLength={1500}
                placeholder="Кто вы, ссылки на сайт и соцсети"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void send()}>
                Отправить заявку
              </button>
            </>
          )}
          {pending && <p className="msg-ok">Заявка на рассмотрении.</p>}
        </>
      )}
      {error && <p className="msg-error">{error}</p>}
      {info && <p className="msg-ok">{info}</p>}
      {reqs.length > 0 && <h3 className="section-title">Ваши заявки</h3>}
      {reqs.map((r) => (
        <div key={r.id} className="ticket glass">
          <div className="ticket-head">
            <b>{r.status === 'pending' ? 'На рассмотрении' : r.status === 'approved' ? 'Одобрена' : 'Отклонена'}</b>
            <span className="muted">{formatDateTime(r.created_at)}</span>
          </div>
          {r.decision_note && <div className="muted">{r.decision_note}</div>}
        </div>
      ))}
    </>
  )
}
