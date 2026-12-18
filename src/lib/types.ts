export interface Profile {
  id: string
  username: string
  display_name: string
  bio: string
  avatar_url: string | null
  is_verified: boolean
  major: boolean
  hide_verified: boolean
  hide_major: boolean
  banner_url: string | null
  public_id: number | null
  frame_id: string | null
  theme_id: string | null
  is_system: boolean
  onboarded: boolean
  terms_accepted_at: string | null
  last_seen_at: string
  created_at: string
}

export type ChatKind = 'direct' | 'group' | 'channel'

export interface ChatSummary {
  chat_id: string
  kind: ChatKind
  /** для группы и канала null */
  peer_id: string | null
  last_sender: string | null
  my_role: 'owner' | 'admin' | 'member'
  can_post: boolean
  member_count: number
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
  kind: MessageKind
  attachment: Attachment | null
  reply_to?: number | null
}

export type MessageKind = 'text' | 'image' | 'video' | 'file' | 'voice' | 'sticker'

export interface Attachment {
  path?: string
  name?: string
  size?: number
  mime?: string
  duration?: number
  width?: number
  height?: number
  sticker?: string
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
  kind: 'purchase' | 'refund' | 'exchange_stars_to_crest' | 'exchange_crest_to_stars' | 'admin_adjust' | 'gift_send' | 'gift_upgrade' | 'gift_convert' | 'market_buy' | 'market_sale' | 'number_buy' | 'crest_send' | 'crest_receive' | 'gift_transfer' | 'design_buy'
  currency: 'stars' | 'crest'
  amount: number
  balance_after: number
  ref: string | null
  created_at: string
}

export interface Presence {
  visible: boolean
  online: boolean | null
  last_seen_at: string | null
}
