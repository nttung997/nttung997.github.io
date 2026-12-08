import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import { Loading } from './Status.jsx'

export function RequireAuth({ children }) {
  const { user, ready } = useAuth()
  const location = useLocation()
  if (!ready) return <Loading label="Checking session" />
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  return children
}
