import { createContext, useCallback, useContext, useState, useEffect, ReactNode } from 'react'
import { User } from '../types'
import { authApi } from '../lib/api'
import { isApiStatus } from '../lib/apiError'
import { notifyDesktopLogin, notifyDesktopLogout } from '../lib/desktopBridge'
import { releasePushOnLogout } from '../lib/push'

interface AuthContextType {
  user: User | null
  isLoading: boolean
  /** The start-up check failed without the server refusing the token (no
   *  network, a 5xx, a 429): `user` is null but the token is kept. */
  sessionError: unknown
  /** Runs the start-up check again. */
  retrySession: () => void
  login: (identifier: string, password: string) => Promise<void>
  register: (username: string, email: string, password: string) => Promise<User>
  logout: () => void
  refreshUser: () => Promise<void>
  adoptToken: (token: string) => void
  isTreasurer: boolean
  isAdmin: boolean
}

const AuthContext = createContext<AuthContextType | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  const [sessionError, setSessionError] = useState<unknown>(null)

  const checkSession = useCallback(() => {
    const token = localStorage.getItem('token')
    if (!token) {
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    setSessionError(null)
    // Trade the stored token for a fresh one on every load, not just verify
    // it with /me — this is the sliding-session behavior desktopplan_windows.md
    // calls for ("call /refresh once per launch"), so a tray app opened at
    // least once every 30 days never re-prompts for a password. Harmless for
    // a normal browser tab too: it just quietly extends that session as well.
    authApi
      .refresh()
      .then((data) => {
        localStorage.setItem('token', data.access_token)
        setUser(data.user)
        // Rust's polling state is in-memory and starts fresh on every app
        // launch — resend the token even for an already-logged-in session.
        notifyDesktopLogin(data.access_token)
      })
      .catch((e) => {
        // Only a 401 says the token is dead (expired, revoked, account
        // deactivated); lib/api's interceptor has already dropped it. No
        // network, a 502 while the Pi restarts, a 429: they say nothing about
        // the token. Keep it and offer a retry, instead of making the member
        // retype their password because they opened the app during a deploy.
        if (isApiStatus(e, 401)) localStorage.removeItem('token')
        else setSessionError(e)
      })
      .finally(() => setIsLoading(false))
  }, [])

  useEffect(() => {
    checkSession()
  }, [checkSession])

  // A phone's Wi-Fi coming back: try again without waiting for a tap.
  useEffect(() => {
    if (!sessionError) return
    window.addEventListener('online', checkSession)
    return () => window.removeEventListener('online', checkSession)
  }, [sessionError, checkSession])

  const login = async (identifier: string, password: string) => {
    const data = await authApi.login({ identifier, password })
    localStorage.setItem('token', data.access_token)
    notifyDesktopLogin(data.access_token)
    setSessionError(null)
    setUser(data.user)
  }

  const register = async (username: string, email: string, password: string) => {
    const newUser = await authApi.register({ username, email, password })
    return newUser
  }

  const logout = () => {
    // Before the token goes: this device stops receiving the account's push
    // notifications, which needs the session one last time.
    releasePushOnLogout(localStorage.getItem('token')).catch((e) => {
      console.warn('[push] could not release this device on logout', e)
    })
    localStorage.removeItem('token')
    notifyDesktopLogout()
    setSessionError(null)
    setUser(null)
  }

  const refreshUser = async () => {
    const fresh = await authApi.me()
    setUser(fresh)
  }

  // A password change revokes every token of the account, this session's
  // included, and the server hands back a fresh one — keep the session going
  // with it (and tell the desktop app, which polls with its own copy).
  const adoptToken = (token: string) => {
    localStorage.setItem('token', token)
    notifyDesktopLogin(token)
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        sessionError,
        retrySession: checkSession,
        login,
        register,
        logout,
        refreshUser,
        adoptToken,
        isTreasurer: user?.role === 'treasurer' || user?.role === 'admin',
        isAdmin: user?.role === 'admin',
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be inside AuthProvider')
  return ctx
}
