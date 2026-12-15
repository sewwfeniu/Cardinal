import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { Avatar } from '../components/Avatar'
import { SettingsDialog } from '../components/SettingsDialog'
import { VerifiedBadge } from '../components/VerifiedBadge'
import { WalletDialog } from '../components/WalletDialog'
import { GiftShelf } from '../components/GiftShelf'
import { ROLE_LABEL } from '../lib/api'
import { formatJoined } from '../lib/format'
import { useStatus } from '../lib/status'
import { useToast } from '../lib/toast'
import { supabase } from '../lib/supabase'
import type { Wallet } from '../lib/types'

function fmt(n: number, max = 3): string {
  return Number(n).toLocaleString('ru-RU', { maximumFractionDigits: max })
}

export function ProfileTab() {
  const { profile } = useAuth()
  const { roles } = useStatus()
  const toast = useToast()
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showWallet, setShowWallet] = useState(false)
  const [copied, setCopied] = useState(false)
  const [myNumber, setMyNumber] = useState<string | null>(null)

  const userId = profile?.id ?? null
  const loadWallet = useCallback(async () => {
    if (!userId) return
    const { data } = await supabase.from('wallets').select('*').eq('user_id', userId).maybeSingle()
    if (data) setWallet(data as Wallet)
  }, [userId])

  useEffect(() => {
    void loadWallet()
  }, [loadWallet])

  useEffect(() => {
    if (!userId) return
    void supabase.rpc('profile_number', { _uid: userId }).then(({ data }) => setMyNumber((data as string | null) ?? null))
  }, [userId])

  if (!profile) return null

  const topRole = ['creator', 'admin', 'moderator'].find((r) => roles.includes(r))

  async function copyUsername() {
    try {
      await navigator.clipboard.writeText(`@${profile?.username ?? ''}`)
      setCopied(true)
      toast.show('Юзернейм скопирован')
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* буфер обмена недоступен */
    }
  }

  return (
    <section className="glass tab-page">
      <header className="tab-head">
        <h1>Профиль</h1>
        <button className="btn btn-icon" onClick={() => setShowSettings(true)} aria-label="Настройки" title="Настройки">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
      </header>

      <div className="profile-body">
        <div className="profile-card">
          <div className="profile-avatar">
            <Avatar name={profile.display_name} seed={profile.id} url={profile.avatar_url} />
          </div>
          <div className="profile-name name-line">
            <span className="ellipsis">{profile.display_name}</span>
            {profile.is_verified && <VerifiedBadge size={20} />}
          </div>
          <button className="profile-username" onClick={() => void copyUsername()} title="Скопировать">
            @{profile.username}
            <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>{copied ? 'скопировано' : ''}</span>
          </button>
          {myNumber && <div className="number-chip">#{myNumber}</div>}
          {topRole && <div className="role-chip">{ROLE_LABEL[topRole]}</div>}
          {profile.bio && <p className="profile-bio">{profile.bio}</p>}
          <p className="muted" style={{ margin: '8px 0 0' }}>В Cardinal с {formatJoined(profile.created_at)}</p>
        </div>

        <button className="glass wallet-card" onClick={() => setShowWallet(true)}>
          <div>
            <div className="muted">Кошелёк</div>
            <div className="wallet-line">
              <b>{fmt(wallet?.stars ?? 0, 0)}</b> звёзд · <b>{fmt(wallet?.crest ?? 0, 3)}</b> crest
            </div>
          </div>
          <span className="chev">›</span>
        </button>

        <h3 className="sub-h">Мои подарки</h3>
        <GiftShelf userId={profile.id} emptyText="Подарков пока нет. Загляните в «Маркет»." />
      </div>

      {showSettings && <SettingsDialog onClose={() => setShowSettings(false)} />}
      {showWallet && (
        <WalletDialog
          userId={profile.id}
          onClose={() => {
            setShowWallet(false)
            void loadWallet()
          }}
        />
      )}
    </section>
  )
}
