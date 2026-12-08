import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext.jsx'
import { Layout } from './components/Layout.jsx'
import { RequireAuth } from './components/RequireAuth.jsx'
import { AuthorPage } from './pages/AuthorPage.jsx'
import { EditPostPage } from './pages/EditPostPage.jsx'
import { FeedPage } from './pages/FeedPage.jsx'
import { LoginPage } from './pages/LoginPage.jsx'
import { PostPage } from './pages/PostPage.jsx'
import { ProfilePage } from './pages/ProfilePage.jsx'
import { RegisterPage } from './pages/RegisterPage.jsx'
import { WritePage } from './pages/WritePage.jsx'
import { useTitle } from './useTitle.js'

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<FeedPage />} />
            <Route path="posts/:id" element={<PostPage />} />
            <Route
              path="posts/:id/edit"
              element={
                <RequireAuth>
                  <EditPostPage />
                </RequireAuth>
              }
            />
            <Route
              path="write"
              element={
                <RequireAuth>
                  <WritePage />
                </RequireAuth>
              }
            />
            <Route path="login" element={<LoginPage />} />
            <Route path="register" element={<RegisterPage />} />
            <Route
              path="profile"
              element={
                <RequireAuth>
                  <ProfilePage />
                </RequireAuth>
              }
            />
            <Route path="authors/:id" element={<AuthorPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}

function NotFound() {
  useTitle('Not found')
  return (
    <section>
      <header className="page-intro">
        <p className="kicker">Missing</p>
        <h1>That page is not on the desk</h1>
      </header>
      <Link className="btn btn-primary" to="/">
        Back to recent writing
      </Link>
    </section>
  )
}
