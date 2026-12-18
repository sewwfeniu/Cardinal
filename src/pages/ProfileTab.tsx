import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { Avatar } from '../components/Avatar'
import { SettingsDialog } from '../components/SettingsDialog'
import { Badges } from '../components/VerifiedBadge'
import { WalletDialog } from '../components/WalletDialog'
import { GiftShelf } from '../components/GiftShelf'
import { RatingBadge } from '../components/RatingCard'
import { invalidateBadge, useBadge } from '../lib/badges'
import { Icon } from '../components/Icon'
import { IdChip } from '../components/IdChip'
import { ProfileMusic } from '../components/ProfileMusic'
import { ProfileLookDialog } from '../components/ProfileLookDialog'
import { backdropTint } from '../lib/gifts'
import { Crest, CrestIcon } from '../components/Coin'
import { CrestCardDialog } from '../components/CrestCardDialog'
import { useCard } from '../lib/card'
import { useNav } from '../lib/nav'
import { QrDialog } from '../components/QrDialog'
import { ROLE_LABEL } from '../lib/api'
import { formatJoined } from '../lib/format'
import { useStatus } from '../lib/status'
import { useToast } from '../lib/toast'
import { supabase } from '../lib/supabase'
import type { Wallet } from '../lib/types'

export function ProfileTab() {
  const { profile } = useAuth()
  const { roles } = useStatus()
  const toast = useToast()
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showWallet, setShowWallet] = useState(false)
  const [showCard, setShowCard] = useState(false)
  const [showQr, setShowQr] = useState(false)
  const [look, setLook] = useState(false)
  const nav = useNav()
  const myCard = useCard(profile?.id)
  const [copied, setCopied] = useState(false)
  const [myNumber, setMyNumber] = useState<string | null>(null)

  const userId = profile?.id ?? null
  const myBadge = useBadge(userId ?? undefined)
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
        <div className="head-left">
          <button className="btn btn-icon" onClick={() => setShowQr(true)} aria-label="QR-код" title="QR-код и сканер">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
              <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
              <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
              <path d="M14 14h2.5v2.5H14zM19 14v.01M14 19.5h.01M17 19.5h3.5M19 17v3.5" />
            </svg>
          </button>
          <h1>Профиль</h1>
        </div>
        <button className="btn btn-icon" onClick={() => setShowSettings(true)} aria-label="Настройки" title="Настройки">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
      </header>

      <div className="profile-body">
        {profile.banner_url && <div className="profile-banner" style={{ backgroundImage: `url("${profile.banner_url}")` }} />}
        <div className={`profile-card${profile.banner_url ? ' with-banner' : ''}${!myBadge?.st_backdrop && myBadge?.theme ? ' ' + myBadge.theme : ''}`} style={{ backgroundImage: backdropTint(myBadge?.st_backdrop) }}>
          <div className="profile-avatar">
            <Avatar name={profile.display_name} seed={profile.id} url={profile.avatar_url} userId={profile.id} />
          </div>
          <div className="profile-name name-line">
            <span className="ellipsis">{profile.display_name}</span>
            <Badges userId={profile.id} verified={profile.is_verified} size={20} /> <RatingBadge userId={profile.id} self />
          </div>
          <button className="profile-username" onClick={() => void copyUsername()} title="Скопировать">
            @{profile.username}
            <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>{copied ? 'скопировано' : ''}</span>
          </button>
          {profile.public_id !== null && profile.public_id !== undefined && <IdChip id={profile.public_id} />}
          {myNumber && <div className="number-chip">#{myNumber}</div>}
          {topRole && <div className="role-chip">{ROLE_LABEL[topRole]}</div>}
          {profile.bio && <p className="profile-bio">{profile.bio}</p>}
          <p className="muted" style={{ margin: '8px 0 0' }}>В Cardinal с {formatJoined(profile.created_at)}</p>
        </div>

        <button type="button" className="glass balance-row" onClick={() => setShowCard(true)} aria-label="Открыть карту Cardinal">
          <span className="balance-row-label">
            <CrestIcon size={22} /> Баланс
            {myCard.card && !myCard.card.show_card && <span className="muted small"> · карта скрыта</span>}
          </span>
          <span className="balance-row-amount">
            <Crest n={wallet?.crest ?? 0} digits={3} />
            <span className="chev">›</span>
          </span>
        </button>


        <button type="button" className="glass balance-row" onClick={() => setLook(true)} aria-label="Оформление профиля">
          <span className="balance-row-label">
            <Icon name="image" size={22} /> Оформление профиля
            <span className="muted small"> · рамки и темы</span>
          </span>
          <span className="balance-row-amount">
            <span className="chev">›</span>
          </span>
        </button>
        {look && <ProfileLookDialog onClose={() => setLook(false)} onChanged={() => invalidateBadge(profile.id)} />}

        <ProfileMusic userId={profile.id} own />

        <h3 className="sub-h">Мои подарки</h3>
        <GiftShelf userId={profile.id} emptyText="Подарков пока нет. Загляните в «Маркет»." />
      </div>

      {showCard && (
        <CrestCardDialog
          self
          user={{ id: profile.id, display_name: profile.display_name, username: profile.username, avatar_url: profile.avatar_url, is_verified: profile.is_verified }}
          balance={wallet?.crest ?? 0}
          onChanged={myCard.reload}
          onClose={() => setShowCard(false)}
          onOpenWallet={() => {
            setShowCard(false)
            setShowWallet(true)
          }}
        />
      )}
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
      {showQr && <QrDialog onClose={() => setShowQr(false)} onOpenUser={(id) => nav.openUser(id)} />}
    </section>
  )
}
