import { ApproveLoginDialog } from './ApproveLoginDialog'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { decodeFile, decodeImageData, drawQrCard, parseCardinalQr, parseLoginQr, QR_COLORS, type QrStyle } from '../lib/qr'
import { useToast } from '../lib/toast'
import { Icon } from './Icon'
import { Overlay } from './Overlay'

type Mode = 'code' | 'scan'

interface Saved {
  color: string
  dots: QrStyle['dots']
}

function loadSaved(uid: string): Saved {
  try {
    const raw = localStorage.getItem(`cardinal.qr.${uid}`)
    if (raw) {
      const v = JSON.parse(raw) as Partial<Saved>
      return { color: QR_COLORS.some((c) => c.id === v.color) ? (v.color as string) : 'ink', dots: v.dots === 'square' || v.dots === 'dots' || v.dots === 'rounded' ? v.dots : 'rounded' }
    }
  } catch {
    /* хранилище недоступно: используем значения по умолчанию */
  }
  return { color: 'ink', dots: 'rounded' }
}

/** Экран QR: «Мой код» (с настройкой и сохранением) и «Сканер» (камера и галерея) */
export function QrDialog({ onClose, onOpenUser }: { onClose: () => void; onOpenUser: (id: string) => void }) {
  const [mode, setMode] = useState<Mode>('code')
  const [loginId, setLoginId] = useState<string | null>(null)
  if (loginId) return <ApproveLoginDialog id={loginId} onClose={onClose} />
  return (
    <Overlay onClose={onClose}>
      <div className="glass-strong modal qr-modal" style={{ borderRadius: 'var(--radius-l)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>{mode === 'code' ? 'Мой QR-код' : 'Сканер'}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </div>
        {mode === 'code' ? <MyCode /> : <Scanner onFound={(id) => { onClose(); onOpenUser(id) }} onLogin={setLoginId} />}
        <div className="seg glass qr-seg">
          <button type="button" className={mode === 'code' ? 'on' : ''} onClick={() => setMode('code')}>
            Мой код
          </button>
          <button type="button" className={mode === 'scan' ? 'on' : ''} onClick={() => setMode('scan')}>
            Сканер
          </button>
        </div>
      </div>
    </Overlay>
  )
}

function MyCode() {
  const { profile } = useAuth()
  const toast = useToast()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [saved, setSaved] = useState<Saved>(() => (profile ? loadSaved(profile.id) : { color: 'ink', dots: 'rounded' }))

  useEffect(() => {
    if (!profile || !canvas.current) return
    drawQrCard(canvas.current, { userId: profile.id, displayName: profile.display_name, username: profile.username, colorId: saved.color, dots: saved.dots })
  }, [profile, saved])

  if (!profile) return null

  function update(next: Partial<Saved>) {
    const v = { ...saved, ...next }
    setSaved(v)
    try {
      localStorage.setItem(`cardinal.qr.${profile?.id}`, JSON.stringify(v))
    } catch {
      /* без сохранения настроек код всё равно работает */
    }
  }

  async function blob(): Promise<Blob | null> {
    return new Promise((res) => canvas.current?.toBlob(res, 'image/png'))
  }

  async function save() {
    const b = await blob()
    if (!b) return toast.show('Не удалось подготовить картинку')
    const url = URL.createObjectURL(b)
    const a = document.createElement('a')
    a.href = url
    a.download = `cardinal-${profile?.username}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
    toast.show('QR-код сохранён в загрузки')
  }

  async function share() {
    const b = await blob()
    if (!b) return
    const file = new File([b], `cardinal-${profile?.username}.png`, { type: 'image/png' })
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Мой QR-код Cardinal' })
      } catch {
        /* пользователь закрыл окно «Поделиться» */
      }
    } else {
      toast.show('На этом устройстве «Поделиться» недоступно, используйте «Сохранить»')
    }
  }

  return (
    <>
      <canvas ref={canvas} className="qr-canvas" aria-label="Ваш QR-код Cardinal" />
      <p className="muted small" style={{ margin: 0, textAlign: 'center' }}>
        Код привязан к вашему постоянному ID, а не к юзернейму: смена юзернейма его не меняет. Читает его только Cardinal.
      </p>
      <div className="qr-swatches" role="radiogroup" aria-label="Цвет">
        {QR_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={saved.color === c.id}
            aria-label={c.name}
            title={c.name}
            className={`qr-swatch${saved.color === c.id ? ' on' : ''}`}
            style={{ background: `linear-gradient(135deg, ${c.from}, ${c.to})` }}
            onClick={() => update({ color: c.id })}
          />
        ))}
      </div>
      <div className="seg glass">
        {(['rounded', 'dots', 'square'] as const).map((d) => (
          <button key={d} type="button" className={saved.dots === d ? 'on' : ''} onClick={() => update({ dots: d })}>
            {d === 'rounded' ? 'Мягкие' : d === 'dots' ? 'Точки' : 'Квадраты'}
          </button>
        ))}
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={() => void share()}>
          Поделиться
        </button>
        <button className="btn btn-primary" onClick={() => void save()}>
          Сохранить в галерею
        </button>
      </div>
    </>
  )
}

function Scanner({ onFound, onLogin }: { onFound: (id: string) => void; onLogin: (id: string) => void }) {
  const { profile } = useAuth()
  const video = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState<'starting' | 'live' | 'denied' | 'none'>('starting')
  const [message, setMessage] = useState('')
  const done = useRef(false)
  const lastBad = useRef(0)

  const handle = useCallback(
    (text: string): boolean => {
      const loginId = parseLoginQr(text)
      if (loginId) {
        if (done.current) return true
        done.current = true
        onLogin(loginId)
        return true
      }
      const id = parseCardinalQr(text)
      if (!id) {
        if (Date.now() - lastBad.current > 1500) {
          lastBad.current = Date.now()
          setMessage('Это не QR-код Cardinal')
        }
        return false
      }
      if (id === profile?.id) {
        setMessage('Это ваш собственный QR-код')
        return false
      }
      if (done.current) return true
      done.current = true
      try {
        navigator.vibrate?.(30)
      } catch {
        /* вибрации нет */
      }
      onFound(id)
      return true
    },
    [onFound, onLogin, profile?.id],
  )

  useEffect(() => {
    let stream: MediaStream | null = null
    let raf = 0
    let stopped = false
    const work = document.createElement('canvas')
    const ctx = work.getContext('2d', { willReadFrequently: true })
    let last = 0

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) return setState('none')
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      } catch (e) {
        const name = (e as DOMException).name
        return setState(name === 'NotFoundError' || name === 'OverconstrainedError' ? 'none' : 'denied')
      }
      if (stopped) return stream.getTracks().forEach((t) => t.stop())
      const v = video.current
      if (!v) return
      v.srcObject = stream
      await v.play().catch(() => undefined)
      setState('live')
      const tick = (t: number) => {
        if (stopped) return
        raf = requestAnimationFrame(tick)
        if (t - last < 110 || !ctx || v.videoWidth === 0) return
        last = t
        const scale = Math.min(1, 640 / v.videoWidth)
        work.width = Math.round(v.videoWidth * scale)
        work.height = Math.round(v.videoHeight * scale)
        ctx.drawImage(v, 0, 0, work.width, work.height)
        const text = decodeImageData(ctx.getImageData(0, 0, work.width, work.height))
        if (text && handle(text)) stopped = true
      }
      raf = requestAnimationFrame(tick)
    }
    void start()
    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [handle])

  async function fromGallery(file: File | undefined) {
    if (!file) return
    setMessage('Ищем QR-код…')
    try {
      const text = await decodeFile(file)
      if (!text) return setMessage('QR-код на фото не найден. Попробуйте другое фото или обрежьте лишнее')
      if (handle(text)) setMessage('')
    } catch {
      setMessage('Не удалось открыть это изображение')
    }
  }

  return (
    <>
      <div className="scan-view">
        <video ref={video} playsInline muted className={state === 'live' ? 'on' : ''} />
        {state === 'live' && <div className="scan-frame" aria-hidden />}
        {state !== 'live' && (
          <div className="scan-note">
            {state === 'starting' && 'Запускаем камеру…'}
            {state === 'denied' && 'Нет доступа к камере. Разрешите его в настройках браузера или выберите QR-код из галереи.'}
            {state === 'none' && 'Камера недоступна на этом устройстве. Выберите QR-код из галереи.'}
          </div>
        )}
      </div>
      <p className="muted" role="status" style={{ margin: 0, textAlign: 'center', minHeight: 22 }}>
        {message || (state === 'live' ? 'Наведите камеру на QR-код Cardinal' : '')}
      </p>
      <label className="btn">
        Выбрать из галереи
        <input type="file" accept="image/*" hidden onChange={(e) => { void fromGallery(e.target.files?.[0]); e.target.value = '' }} />
      </label>
    </>
  )
}
