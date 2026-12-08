import { Link, Outlet } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import { Loading } from './Status.jsx'

export function Layout() {
  const { user, ready, logout } = useAuth()

  return (
    <div className="shell">
      <header className="site-header">
        <div className="site-header-inner">
          <Link to="/" className="wordmark">
            Folio
          </Link>
          <nav aria-label="Account">
            {!ready ? null : user ? (
              <>
                <Link to="/write">Write</Link>
                <Link to="/profile">{user.name}</Link>
                <button type="button" className="nav-button" onClick={logout}>
                  Sign out
                </button>
              </>
            ) : (
              <>
                <Link to="/login">Sign in</Link>
                <Link to="/register">Register</Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main className="site-main">{ready ? <Outlet /> : <Loading label="Checking session" />}</main>
      <footer className="site-footer">
        <p>Posts are stored in db.json. A change here is a change you can commit.</p>
      </footer>
    </div>
  )
}
