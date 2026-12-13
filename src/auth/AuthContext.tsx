import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { configured, supabase } from '../lib/supabase'
import { getDeviceId, getDeviceLabel } from '../lib/device'
import { initOutbox, resetOutbox } from '../lib/outbox'
import type { Profile } from '../lib/types'

interface SignUpInput {
  email: string
  password: string
  username: string
  displayName: string
}

interface AuthState {
  session: Session | null
  profile: Profile | null
  loading: boolean
  signIn: (email: string, password: string) => Promise<string | null>
  signUp: (input: SignUpInput) => Promise<{ error: string | null; needsConfirm: boolean }>
  verifyEmailCode: (email: string, code: string) => Promise<string | null>
  resendEmailCode: (email: string) => Promise<string | null>
  signOut: () => Promise<void>
  updateProfile: (patch: Partial<Pick<Profile, 'display_name' | 'bio' | 'avatar_url'>>) => Promise<string | null>
}

const AuthContext = createContext<AuthState | null>(null)

function humanizeAuthError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('invalid login credentials')) return 'Неверный email или пароль'
  if (m.includes('email not confirmed')) return 'Подтвердите email: мы отправили вам письмо с кодом'
  if (m.includes('already registered') || m.includes('already been registered')) return 'Этот email уже зарегистрирован'
  if (m.includes('password should be at least')) return 'Пароль слишком короткий (минимум 8 символов)'
  if (m.includes('token has expired') || m.includes('otp_expired') || m.includes('invalid')) {
    if (m.includes('email') && !m.includes('token')) return 'Некорректный email'
    return 'Неверный или просроченный код'
  }
  if (m.includes('rate limit') || m.includes('too many') || m.includes('security purposes')) {
    return 'Слишком много попыток. Подождите немного'
  }
  if (m.includes('unable to validate email')) return 'Некорректный email'
  if (m.includes('failed to fetch') || m.includes('network')) return 'Нет соединения с сервером'
  return 'Что-то пошло не так. Попробуйте ещё раз'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(configured)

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

  // профиль, очередь отправки и учёт устройства — на каждого вошедшего пользователя
  useEffect(() => {
    if (!userId) {
      setProfile(null)
      resetOutbox()
      return
    }
    let cancelled = false
    void supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single()
      .then(({ data }) => {
        if (!cancelled && data) setProfile(data as Profile)
      })
    initOutbox(userId)
    void supabase.rpc('register_login', { _device_id: getDeviceId(), _label: getDeviceLabel() })
    return () => {
      cancelled = true
    }
  }, [userId])

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    return error ? humanizeAuthError(error.message) : null
  }, [])

  const signUp = useCallback(async (input: SignUpInput) => {
    const username = input.username.trim().toLowerCase()
    const { data: free, error: checkError } = await supabase.rpc('username_available', { _u: username })
    if (checkError) return { error: humanizeAuthError(checkError.message), needsConfirm: false }
    if (!free) return { error: 'Этот юзернейм занят или недоступен', needsConfirm: false }

    const { data, error } = await supabase.auth.signUp({
      email: input.email.trim(),
      password: input.password,
      options: { data: { username, display_name: input.displayName.trim() || username } },
    })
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
    () => ({ session, profile, loading, signIn, signUp, verifyEmailCode, resendEmailCode, signOut, updateProfile }),
    [session, profile, loading, signIn, signUp, verifyEmailCode, resendEmailCode, signOut, updateProfile],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
