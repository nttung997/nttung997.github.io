import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { api } from '../api/client.js'

const TOKEN_KEY = 'folio-token'
const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY))
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let active = true
    if (!token) {
      setUser(null)
      setReady(true)
      return () => {
        active = false
      }
    }

    api('/api/auth/me', { token })
      .then((me) => {
        if (active) setUser(me)
      })
      .catch(() => {
        sessionStorage.removeItem(TOKEN_KEY)
        if (!active) return
        setToken(null)
        setUser(null)
      })
      .finally(() => {
        if (active) setReady(true)
      })

    return () => {
      active = false
    }
  }, [token])

  const value = useMemo(() => {
    async function login(email, password) {
      const result = await api('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      })
      sessionStorage.setItem(TOKEN_KEY, result.token)
      setToken(result.token)
      setUser(result.user)
      return result.user
    }

    async function register(name, email, password) {
      const result = await api('/api/auth/register', {
        method: 'POST',
        body: { name, email, password },
      })
      sessionStorage.setItem(TOKEN_KEY, result.token)
      setToken(result.token)
      setUser(result.user)
      return result.user
    }

    async function logout() {
      const current = token
      sessionStorage.removeItem(TOKEN_KEY)
      setToken(null)
      setUser(null)
      if (!current) return
      try {
        await api('/api/auth/logout', { method: 'POST', token: current })
      } catch {
        // The session is already gone on the client.
      }
    }

    function updateUser(next) {
      setUser(next)
    }

    return { user, token, ready, login, register, logout, updateUser }
  }, [user, token, ready])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthContext')
  return value
}
