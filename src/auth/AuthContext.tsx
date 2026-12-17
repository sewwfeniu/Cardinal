import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { configured, supabase } from '../lib/supabase'
import { getDeviceId, getDeviceLabel } from '../lib/device'
import { initOutbox, resetOutbox } from '../lib/outbox'
import type { Profile } from '../lib/types'

interface AuthState {
  session: Session | null
  profile: Profile | null
  /** причина, по которой профиль не загрузился (null — всё хорошо или ещё грузим) */
  profileError: string | null
  retryProfile: () => void
  loading: boolean
  signIn: (email: string, password: string) => Promise<string | null>
  signUp: (email: string, password: string) => Promise<{ error: string | null; needsConfirm: boolean }>
  verifyEmailCode: (email: string, code: string) => Promise<string | null>
  resendEmailCode: (email: string) => Promise<string | null>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
  updateProfile: (patch: Partial<Pick<Profile, 'display_name' | 'bio' | 'avatar_url'>>) => Promise<string | null>
}

const AuthContext = createContext<AuthState | null>(null)

function humanizeAuthError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('invalid login credentials')) return 'Неверный email или пароль'
  if (m.includes('email not confirmed')) return 'Подтвердите email: мы отправили вам письмо с кодом'
  if (m.includes('already registered') || m.includes('already been registered')) return 'Этот email уже зарегистрирован'
  if (m.includes('password should be at least')) return 'Пароль слишком короткий (минимум 8 символов)'
  if (m.includes('token has expired') || m.includes('otp_expired')) return 'Код просрочен. Запросите новый'
  if (m.includes('invalid') && m.includes('token')) return 'Неверный код'
  if (m.includes('rate limit') || m.includes('too many') || m.includes('security purposes')) {
    return 'Слишком много попыток. Подождите немного'
  }
  if (m.includes('invalid email') || m.includes('unable to validate email')) return 'Некорректный email'
  if (m.includes('failed to fetch') || m.includes('network')) return 'Нет соединения с сервером'
  return 'Что-то пошло не так. Попробуйте ещё раз'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(configured)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!configured) return
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const userId = session?.user.id ?? null

  const refreshProfile = useCallback(async () => {
    if (!userId) return
    const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
    if (data) setProfile(data as Profile)
  }, [userId])

  // Загрузка профиля: повторы, самовосстановление и понятная ошибка вместо вечного спиннера
  useEffect(() => {
    if (!userId) {
      setProfile(null)
      setProfileError(null)
      resetOutbox()
      return
    }
    let alive = true
    setProfileError(null)
    void (async () => {
      let lastError = ''
      for (let i = 0; i < 3 && alive; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, i * 700))
        const res = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
        if (res.error) {
          lastError = res.error.code ? `${res.error.code}: ${res.error.message}` : res.error.message
          continue
        }
        if (res.data) {
          if (alive) setProfile(res.data as Profile)
          return
        }
        // строки профиля нет: создаём её (миграции/триггер могли отработать позже регистрации)
        const fix = await supabase.rpc('ensure_profile')
        if (fix.error) {
          lastError = fix.error.code ? `${fix.error.code}: ${fix.error.message}` : fix.error.message
          continue
        }
      }
      if (alive) setProfileError(lastError || 'Профиль не найден')
    })()
    initOutbox(userId)
    void supabase.rpc('register_login', { _device_id: getDeviceId(), _label: getDeviceLabel() })
    return () => {
      alive = false
    }
  }, [userId, attempt])

  const retryProfile = useCallback(() => setAttempt((n) => n + 1), [])

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    return error ? humanizeAuthError(error.message) : null
  }, [])

  const signUp = useCallback(async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password })
    if (error) return { error: humanizeAuthError(error.message), needsConfirm: false }
    return { error: null, needsConfirm: !data.session }
  }, [])

  const verifyEmailCode = useCallback(async (email: string, code: string) => {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'signup' })
    return error ? humanizeAuthError(error.message) : null
  }, [])

  const resendEmailCode = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() })
    return error ? humanizeAuthError(error.message) : null
  }, [])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
  }, [])

  const updateProfile = useCallback(
    async (patch: Partial<Pick<Profile, 'display_name' | 'bio' | 'avatar_url'>>) => {
      if (!userId) return 'Вы не вошли'
      const { data, error } = await supabase.from('profiles').update(patch).eq('id', userId).select().single()
      if (error) return 'Не удалось сохранить профиль'
      setProfile(data as Profile)
      return null
    },
    [userId],
  )

  const value = useMemo<AuthState>(
    () => ({ session, profile, profileError, retryProfile, loading, signIn, signUp, verifyEmailCode, resendEmailCode, signOut, refreshProfile, updateProfile }),
    [session, profile, profileError, retryProfile, loading, signIn, signUp, verifyEmailCode, resendEmailCode, signOut, refreshProfile, updateProfile],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
