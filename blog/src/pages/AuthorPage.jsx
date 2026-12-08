import { useParams } from 'react-router-dom'
import { useResource } from '../api/useResource.js'
import { Avatar } from '../components/Avatar.jsx'
import { PostCard } from '../components/PostCard.jsx'
import { EmptyState, ErrorState, Loading } from '../components/Status.jsx'
import { useTitle } from '../useTitle.js'

export function AuthorPage() {
  const { id } = useParams()
  const author = useResource(`/api/users/${id}`)
  const posts = useResource(author.status === 'ready' ? `/api/users/${id}/posts` : null)
  useTitle(author.data?.name || 'Writer')

  return (
    <section>
      {author.status === 'loading' ? <Loading label="Loading writer" /> : null}
      {author.status === 'error' ? (
        <ErrorState error={author.error} onRetry={() => author.reload().catch(() => {})} />
      ) : null}
      {author.data ? (
        <header className="page-intro author-intro">
          <Avatar name={author.data.name} id={author.data.id} />
          <div>
            <p className="kicker">Writer</p>
            <h1>{author.data.name}</h1>
            {author.data.bio ? <p className="lede">{author.data.bio}</p> : <p className="lede">No bio yet.</p>}
          </div>
        </header>
      ) : null}
      {posts.status === 'loading' ? <Loading label="Loading posts" /> : null}
      {posts.status === 'error' ? (
        <ErrorState error={posts.error} onRetry={() => posts.reload().catch(() => {})} />
      ) : null}
      {posts.status === 'ready' && posts.data.length === 0 ? <EmptyState>No posts yet.</EmptyState> : null}
      {posts.status === 'ready' && posts.data.length > 0 ? (
        <div className="post-list">
          {posts.data.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      ) : null}
    </section>
  )
}
