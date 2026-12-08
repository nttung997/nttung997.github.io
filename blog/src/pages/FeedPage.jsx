import { useResource } from '../api/useResource.js'
import { PostCard } from '../components/PostCard.jsx'
import { EmptyState, ErrorState, Loading } from '../components/Status.jsx'
import { useTitle } from '../useTitle.js'

export function FeedPage() {
  const { data, status, error, reload } = useResource('/api/posts')
  useTitle('Recent writing')

  return (
    <section>
      <header className="page-intro">
        <p className="kicker">Field notes</p>
        <h1>Recent writing</h1>
        <p className="lede">
          Short posts from people at the desk. Sign in to write, comment, and keep a profile.
        </p>
      </header>
      {status === 'loading' ? <Loading label="Loading posts" /> : null}
      {status === 'error' ? <ErrorState error={error} onRetry={() => reload().catch(() => {})} /> : null}
      {status === 'ready' && data.length === 0 ? (
        <EmptyState>No posts yet. The first one can be yours.</EmptyState>
      ) : null}
      {status === 'ready' && data.length > 0 ? (
        <div className="post-list">
          {data.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      ) : null}
    </section>
  )
}
