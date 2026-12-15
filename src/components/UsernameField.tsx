import { useEffect } from 'react'
import { USERNAME_HELP } from '../lib/api'
import { useUsernameCheck } from '../lib/useUsernameCheck'

interface Props {
  value: string
  onChange: (v: string) => void
  /** сообщает родителю, можно ли сохранять (юзернейм свободен и подходит) */
  onValidity?: (ok: boolean) => void
  autoFocus?: boolean
}

/** Поле @юзернейма с проверкой стандартов и занятости на сервере в реальном времени */
export function UsernameField({ value, onChange, onValidity, autoFocus }: Props) {
  const { code, checking } = useUsernameCheck(value)
  const ok = code === 'ok'

  const valid = ok && !checking
  useEffect(() => {
    onValidity?.(valid)
  }, [valid, onValidity])

  let hint = ''
  let cls = 'hint'
  if (value.trim() === '') hint = 'Латиница, цифры и «_», от 5 символов. По нему вас найдут в поиске'
  else if (checking) hint = 'Проверяем…'
  else if (code === 'error') {
    hint = 'Не удалось проверить. Проверьте соединение'
    cls = 'hint bad'
  } else if (code) {
    hint = USERNAME_HELP[code] ?? ''
    cls = code === 'ok' || code === 'same' ? 'hint good' : 'hint bad'
  }

  return (
    <>
      <div className="username-wrap">
        <span className="username-at">@</span>
        <input
          className="field username-input"
          placeholder="username"
          value={value}
          maxLength={32}
          autoFocus={autoFocus}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          onChange={(e) => onChange(e.target.value.replace(/^@/, '').toLowerCase())}
        />
      </div>
      <p className={cls}>{hint}</p>
    </>
  )
}
