import { useEffect, useRef, useState } from 'react'
import { formatBytes, formatDuration, signedUrl, useSignedUrl } from '../lib/chatMedia'
import type { Message } from '../lib/types'
import { Icon } from './Icon'

export function stickerSrc(id: string): string {
  return `/stickers/${id}.svg`
}

/** одновременно играет только одно голосовое */
let currentAudio: HTMLAudioElement | null = null

function VoicePlayer({ path, duration }: { path: string; duration: number }) {
  const { url, failed } = useSignedUrl(path)
  const ref = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)

  useEffect(() => {
    const a = ref.current
    if (!a) return
    const tick = () => setPos(a.currentTime)
    const end = () => {
      setPlaying(false)
      setPos(0)
    }
    const paused = () => setPlaying(false)
    a.addEventListener('timeupdate', tick)
    a.addEventListener('ended', end)
    a.addEventListener('pause', paused)
    return () => {
      if (currentAudio === a) currentAudio = null
      a.pause()
      a.removeEventListener('pause', paused)
      a.removeEventListener('timeupdate', tick)
      a.removeEventListener('ended', end)
    }
  }, [url])

  function toggle() {
    const a = ref.current
    if (!a) return
    if (playing) {
      a.pause()
      setPlaying(false)
    } else {
      if (currentAudio && currentAudio !== a) currentAudio.pause()
      currentAudio = a
      void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
    }
  }

  const pct = duration > 0 ? Math.min(100, (pos / duration) * 100) : 0
  return (
    <div className="voice">
      <button className="voice-btn" onClick={(e) => { e.stopPropagation(); toggle() }} disabled={!url} aria-label={playing ? 'Пауза' : 'Слушать'}>
        <Icon name={playing ? 'pause' : 'play'} size={16} />
      </button>
      <div
        className="voice-track"
        role="slider"
        aria-label="Перемотка"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(pos)}
        onClick={(e) => {
          e.stopPropagation()
          const a = ref.current
          if (!a || !duration) return
          const r = e.currentTarget.getBoundingClientRect()
          a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration
          setPos(a.currentTime)
        }}
      >
        <div className="voice-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="voice-time">{failed ? 'недоступно' : formatDuration(playing || pos > 0 ? pos : duration)}</span>
      {url && <audio ref={ref} src={url} preload="none" />}
    </div>
  )
}

function FileCard({ path, name, size }: { path: string; name: string; size: number }) {
  const [busy, setBusy] = useState(false)
  async function open(e: React.MouseEvent) {
    e.stopPropagation()
    setBusy(true)
    const url = await signedUrl(path)
    setBusy(false)
    if (url) window.open(url, '_blank', 'noopener')
  }
  return (
    <button className="file-card" onClick={(e) => void open(e)} disabled={busy}>
      <span className="file-ico"><Icon name="file" size={26} /></span>
      <span className="file-meta">
        <b className="ellipsis">{name || 'Файл'}</b>
        <span>{formatBytes(size)}</span>
      </span>
    </button>
  )
}

/** Содержимое сообщения: текст, фото, видео, файл, голосовое или стикер */
export function MessageContent({ m }: { m: Pick<Message, 'kind' | 'body' | 'attachment'> }) {
  const a = m.attachment
  const { url, failed } = useSignedUrl(m.kind === 'image' || m.kind === 'video' ? a?.path : undefined)

  if (m.kind === 'text' || !a) return <>{m.body}</>

  if (m.kind === 'sticker' && a.sticker) return <img className="sticker-img" src={stickerSrc(a.sticker)} alt="Стикер" draggable={false} />

  return (
    <>
      {m.kind === 'image' && (
        <div className="msg-media" style={a.width && a.height ? { aspectRatio: `${a.width} / ${a.height}` } : undefined}>
          {url ? (
            <a href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              <img src={url} alt={a.name ?? 'Фото'} loading="lazy" />
            </a>
          ) : (
            <div className="skeleton" style={{ minHeight: 140 }}>{failed ? 'Файл недоступен' : ''}</div>
          )}
        </div>
      )}
      {m.kind === 'video' && (
        <div className="msg-media" style={a.width && a.height ? { aspectRatio: `${a.width} / ${a.height}` } : undefined}>
          {url ? <video src={url} controls preload="metadata" playsInline onClick={(e) => e.stopPropagation()} /> : <div className="skeleton" style={{ minHeight: 140 }}>{failed ? 'Файл недоступен' : ''}</div>}
        </div>
      )}
      {m.kind === 'file' && a.path && <FileCard path={a.path} name={a.name ?? ''} size={a.size ?? 0} />}
      {m.kind === 'voice' && a.path && <VoicePlayer path={a.path} duration={a.duration ?? 0} />}
      {m.body && <div className="msg-caption">{m.body}</div>}
    </>
  )
}
