export type RealtimeState = 'connecting' | 'online' | 'reconnecting'

interface Props {
  online: boolean
  realtime: RealtimeState
  queued: number
}

/** Полоса статуса соединения над списком чатов */
export function ConnectionBanner({ online, realtime, queued }: Props) {
  if (online && realtime === 'online') return null

  let text: string
  if (!online) {
    text = queued > 0 ? `Нет сети · ждут отправки: ${queued}` : 'Нет сети'
  } else if (realtime === 'connecting') {
    text = 'Подключение…'
  } else {
    text = queued > 0 ? `Соединение потеряно, переподключаемся · ждут отправки: ${queued}` : 'Соединение потеряно, переподключаемся…'
  }

  return (
    <div className={`conn-banner ${online ? 'warn' : 'off'}`} role="status">
      <span className="conn-dot" />
      {text}
    </div>
  )
}
