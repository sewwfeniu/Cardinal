import jsQR from 'jsqr'
import QRCode from 'qrcode'

/** Публичный адрес приложения (если задан), иначе используется схема cardinal:// */
const PUBLIC_URL = ((import.meta.env.VITE_PUBLIC_URL as string | undefined) ?? '').replace(/\/+$/, '')
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/** QR строится по неизменяемому ID аккаунта, а не по юзернейму: смена юзернейма его не меняет */
export function qrPayload(userId: string): string {
  return PUBLIC_URL ? `${PUBLIC_URL}/u/${userId}` : `cardinal://u/${userId}`
}

/** Возвращает ID пользователя, только если это QR-код Cardinal. Любое другое содержимое отвергается */
export function parseCardinalQr(text: string): string | null {
  const t = text.trim()
  const allowed = ['cardinal://u/', ...(PUBLIC_URL ? [`${PUBLIC_URL}/u/`] : []), `${window.location.origin}/u/`]
  for (const prefix of allowed) {
    if (t.toLowerCase().startsWith(prefix.toLowerCase())) {
      const rest = t.slice(prefix.length)
      if (new RegExp(`^${UUID}$`, 'i').test(rest)) return rest.toLowerCase()
    }
  }
  return null
}

/** QR входа на сайте: id запроса. Секрет в QR не попадает */
export function loginPayload(requestId: string): string {
  return `${PUBLIC_URL || window.location.origin}/login/${requestId}`
}

export function parseLoginQr(text: string): string | null {
  const t = text.trim()
  const allowed = ['cardinal://login/', ...(PUBLIC_URL ? [`${PUBLIC_URL}/login/`] : []), `${window.location.origin}/login/`]
  for (const prefix of allowed) {
    if (t.toLowerCase().startsWith(prefix.toLowerCase())) {
      const rest = t.slice(prefix.length)
      if (new RegExp(`^${UUID}$`, 'i').test(rest)) return rest.toLowerCase()
    }
  }
  return null
}

export interface QrStyle {
  color: string
  dots: 'square' | 'dots' | 'rounded'
}

export const QR_COLORS: { id: string; name: string; from: string; to: string; card: [string, string] }[] = [
  { id: 'ink', name: 'Графит', from: '#1b1f2a', to: '#3b4256', card: ['#dfe4ee', '#b9c2d6'] },
  { id: 'crimson', name: 'Кардинал', from: '#8f1530', to: '#d2344f', card: ['#ffe3e8', '#f3a3b3'] },
  { id: 'forest', name: 'Лес', from: '#0d4f3c', to: '#1f8a65', card: ['#dcf4e8', '#9ed9bd'] },
  { id: 'ocean', name: 'Океан', from: '#0b3b73', to: '#2477c9', card: ['#dcebfb', '#9cc4ee'] },
  { id: 'plum', name: 'Слива', from: '#4a1a6b', to: '#8a3fc2', card: ['#eddff9', '#c9a2ea'] },
  { id: 'gold', name: 'Золото', from: '#6b4a07', to: '#b8861b', card: ['#fbefcf', '#ecd08a'] },
]

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export interface QrCardInput {
  userId: string
  displayName: string
  username: string
  colorId: string
  dots: QrStyle['dots']
}

/** Рисует карточку с QR-кодом 1080×1440 (годится и для экрана, и для сохранения в галерею) */
export function drawQrCard(canvas: HTMLCanvasElement, input: QrCardInput): void {
  const W = 1080
  const H = 1440
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const color = QR_COLORS.find((c) => c.id === input.colorId) ?? QR_COLORS[0]

  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, color.card[0])
  bg.addColorStop(1, color.card[1])
  ctx.fillStyle = bg
  rr(ctx, 0, 0, W, H, 72)
  ctx.fill()

  // белая панель под код: для надёжного распознавания
  const px = 90
  const py = 150
  const ps = W - 180
  ctx.fillStyle = '#ffffff'
  ctx.shadowColor = 'rgba(20,25,50,0.22)'
  ctx.shadowBlur = 50
  ctx.shadowOffsetY = 18
  rr(ctx, px, py, ps, ps, 56)
  ctx.fill()
  ctx.shadowColor = 'transparent'

  const qr = QRCode.create(qrPayload(input.userId), { errorCorrectionLevel: 'H' })
  const n = qr.modules.size
  const data = qr.modules.data
  const margin = 60
  const cell = (ps - margin * 2) / n
  const ox = px + margin
  const oy = py + margin
  const fg = ctx.createLinearGradient(ox, oy, ox + n * cell, oy + n * cell)
  fg.addColorStop(0, color.from)
  fg.addColorStop(1, color.to)
  ctx.fillStyle = fg

  const isFinder = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7)
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!data[r * n + c] || isFinder(r, c)) continue
      const x = ox + c * cell
      const y = oy + r * cell
      if (input.dots === 'square') ctx.fillRect(x, y, cell + 0.5, cell + 0.5)
      else if (input.dots === 'dots') {
        ctx.beginPath()
        ctx.arc(x + cell / 2, y + cell / 2, cell * 0.46, 0, Math.PI * 2)
        ctx.fill()
      } else {
        rr(ctx, x + cell * 0.04, y + cell * 0.04, cell * 0.92, cell * 0.92, cell * 0.3)
        ctx.fill()
      }
    }
  }
  // «глаза» в углах: скруглённая рамка и квадрат
  const eye = (r0: number, c0: number) => {
    const x = ox + c0 * cell
    const y = oy + r0 * cell
    ctx.fillStyle = fg
    rr(ctx, x, y, cell * 7, cell * 7, cell * 2)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    rr(ctx, x + cell, y + cell, cell * 5, cell * 5, cell * 1.3)
    ctx.fill()
    ctx.fillStyle = fg
    rr(ctx, x + cell * 2, y + cell * 2, cell * 3, cell * 3, cell * 0.9)
    ctx.fill()
  }
  eye(0, 0)
  eye(0, n - 7)
  eye(n - 7, 0)

  // знак Cardinal в центре (код с уровнем коррекции H переживает закрытие ~25% площади)
  const cx = px + ps / 2
  const cy = py + ps / 2
  const lr = ps * 0.085
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(cx, cy, lr * 1.25, 0, Math.PI * 2)
  ctx.fill()
  const lg = ctx.createLinearGradient(cx - lr, cy - lr, cx + lr, cy + lr)
  lg.addColorStop(0, color.from)
  lg.addColorStop(1, color.to)
  ctx.fillStyle = lg
  ctx.beginPath()
  ctx.moveTo(cx, cy - lr)
  ctx.lineTo(cx + lr * 0.85, cy - lr * 0.55)
  ctx.lineTo(cx + lr * 0.85, cy + lr * 0.1)
  ctx.quadraticCurveTo(cx + lr * 0.8, cy + lr * 0.75, cx, cy + lr)
  ctx.quadraticCurveTo(cx - lr * 0.8, cy + lr * 0.75, cx - lr * 0.85, cy + lr * 0.1)
  ctx.lineTo(cx - lr * 0.85, cy - lr * 0.55)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `700 ${lr * 1.05}px system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('C', cx, cy + lr * 0.02)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = color.from
  ctx.font = '600 44px system-ui, -apple-system, sans-serif'
  ctx.fillText('CARDINAL', W / 2, 96)
  const name = input.displayName.length > 26 ? input.displayName.slice(0, 25) + '…' : input.displayName
  ctx.fillStyle = '#10131c'
  ctx.font = '700 72px system-ui, -apple-system, sans-serif'
  ctx.fillText(name, W / 2, py + ps + 130)
  ctx.fillStyle = color.from
  ctx.font = '500 52px system-ui, -apple-system, sans-serif'
  ctx.fillText(`@${input.username}`, W / 2, py + ps + 205)
  ctx.fillStyle = 'rgba(16,19,28,0.55)'
  ctx.font = '400 36px system-ui, -apple-system, sans-serif'
  ctx.fillText('Наведите камеру в Cardinal → Профиль → QR', W / 2, H - 70)
}

/** Распознавание QR на картинке: сначала как есть, затем с инверсией */
export function decodeImageData(img: ImageData): string | null {
  const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })
  return r?.data ?? null
}

export async function decodeFile(file: File): Promise<string | null> {
  const bmp = await createImageBitmap(file)
  try {
    // большие фото уменьшаем, маленькие оставляем: так код читается надёжнее и быстрее
    for (const maxSide of [1600, 900]) {
      const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
      const c = document.createElement('canvas')
      c.width = Math.round(bmp.width * scale)
      c.height = Math.round(bmp.height * scale)
      const ctx = c.getContext('2d', { willReadFrequently: true })
      if (!ctx) return null
      ctx.drawImage(bmp, 0, 0, c.width, c.height)
      const text = decodeImageData(ctx.getImageData(0, 0, c.width, c.height))
      if (text) return text
    }
    return null
  } finally {
    bmp.close()
  }
}
