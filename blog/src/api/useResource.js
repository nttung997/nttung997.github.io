import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext.jsx'
import { api } from './client.js'

export function useResource(path) {
  const { token } = useAuth()
  const requestId = useRef(0)
  const [state, setState] = useState({
    status: path ? 'loading' : 'idle',
    data: null,
    error: null,
  })

  const reload = useCallback(async ({ keepData = false } = {}) => {
    if (!path) return null
    const id = requestId.current + 1
    requestId.current = id
    setState((current) => ({
      status: 'loading',
      data: keepData ? current.data : null,
      error: null,
    }))
    try {
      const data = await api(path, { token })
      if (requestId.current === id) {
        setState({ status: 'ready', data, error: null })
      }
      return data
    } catch (error) {
      if (requestId.current === id) {
        setState((current) => ({
          status: 'error',
          data: keepData ? current.data : null,
          error,
        }))
      }
      throw error
    }
  }, [path, token])

  useEffect(() => {
    if (!path) {
      setState({ status: 'idle', data: null, error: null })
      return undefined
    }
    reload().catch(() => {})
    return undefined
  }, [path, reload])

  return { ...state, reload }
}
