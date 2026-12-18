import { useState } from 'react'
import { formatPublicId } from '../lib/publicId'

/** Постоянный числовой ID аккаунта: нажатие копирует его */
export function IdChip({ id }: { id: number | string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(String(id))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* буфер обмена недоступен: ID виден на экране, его можно выделить */
    }
  }
  return (
    <button type="button" className="id-chip" onClick={() => void copy()} title="Скопировать ID">
      ID {formatPublicId(id)}
      {copied && <span className="muted"> · скопировано</span>}
    </button>
  )
}
