export interface Profile {
  id: string
  username: string
  display_name: string
  bio: string
  avatar_url: string | null
  is_verified: boolean
  is_system: boolean
  last_seen_at: string
  created_at: string
}

export interface ChatSummary {
  chat_id: string
  peer_id: string
  peer_username: string
  peer_display_name: string
  peer_avatar_url: string | null
  peer_is_verified: boolean
  peer_is_system: boolean
  last_body: string | null
  last_at: string
  unread: number
}

export interface Message {
  id: number
  chat_id: string
  sender_id: string
  client_id: string | null
  body: string
  created_at: string
  edited_at: string | null
  deleted_at: string | null
}

export interface Wallet {
  user_id: string
  stars: number
  crest: number
  updated_at: string
}

export interface StarPackage {
  id: string
  stars: number
  tg_stars: number
  sort: number
}

export interface WalletTx {
  id: number
  kind: 'purchase' | 'refund' | 'exchange_stars_to_crest' | 'exchange_crest_to_stars' | 'admin_adjust'
  currency: 'stars' | 'crest'
  amount: number
  balance_after: number
  ref: string | null
  created_at: string
}
