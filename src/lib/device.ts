const KEY = 'cardinal:device'
let memoryId: string | null = null

/** Постоянный идентификатор этого браузера (для уведомлений о входе с нового устройства) */
export function getDeviceId(): string {
  if (memoryId) return memoryId
  try {
    let id = localStorage.getItem(KEY)
    if (!id) {
      id = crypto.randomUUID()
      localStorage.setItem(KEY, id)
    }
    memoryId = id
  } catch {
    memoryId = crypto.randomUUID()
  }
  return memoryId
}

/** Человекочитаемое название устройства, например «Chrome · Windows» */
export function getDeviceLabel(): string {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Браузер'
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iPod/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'ОС неизвестна'
  return `${browser} · ${os}`
}
