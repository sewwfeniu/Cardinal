import { useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { Avatar } from './Avatar'

export function ProfileDialog({ onClose }: { onClose: () => void }) {
  const { profile, session, updateProfile, signOut } = useAuth()
  const [name, setName] = useState(profile?.display_name ?? '')
  const [bio, setBio] = useState(profile?.bio ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!profile) return null

  async function save() {
    const display = name.trim()
    if (!display) return setError('Имя не может быть пустым')
    setBusy(true)
    setError('')
    const err = await updateProfile({ display_name: display, bio: bio.trim() })
    setBusy(false)
    if (err) setError(err)
    else onClose()
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="glass-strong modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <h2>Профиль</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <Avatar name={profile.display_name} seed={profile.id} url={profile.avatar_url} />
          <div>
            <div className="muted">@{profile.username}</div>
            <div className="muted">{session?.user.email}</div>
          </div>
        </div>
        <input className="field" placeholder="Имя" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
        <textarea
          className="field"
          placeholder="О себе"
          rows={3}
          maxLength={280}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
        />
        {error && <p className="msg-error">{error}</p>}
        <div className="modal-actions">
          <button className="btn" onClick={() => void signOut()}>
            Выйти
          </button>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>
            Сохранить
          </button>
        </div>
      </div>
    </div>
  )
}
