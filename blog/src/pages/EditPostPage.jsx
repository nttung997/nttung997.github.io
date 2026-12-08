import { Link, useParams } from 'react-router-dom'
import { useResource } from '../api/useResource.js'
import { useAuth } from '../auth/AuthContext.jsx'
import { ErrorState, Loading } from '../components/Status.jsx'
import { useTitle } from '../useTitle.js'
import { PostEditor } from './PostEditor.jsx'

export function EditPostPage() {
  const { id } = useParams()
  const { user } = useAuth()
  const { data, status, error, reload } = useResource(`/api/posts/${id}`)
  useTitle('Edit post')
  const blocked = data && user?.id !== data.author.id

  return (
    <section>
      {status === 'loading' ? <Loading label="Loading post" /> : null}
      {status === 'error' ? <ErrorState error={error} onRetry={() => reload().catch(() => {})} /> : null}
      {blocked ? (
        <>
          <header className="page-intro">
            <p className="kicker">Locked</p>
            <h1>Only the author can edit this post</h1>
            <p className="lede">You can read it. The change itself is refused.</p>
          </header>
          <Link className="btn btn-primary" to={`/posts/${id}`}>
            Back to the post
          </Link>
        </>
      ) : null}
      {data && !blocked ? <PostEditor key={data.id} initial={data} postId={data.id} /> : null}
    </section>
  )
}
