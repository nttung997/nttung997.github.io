import { Link } from 'react-router-dom'
import { excerpt, formatDate } from '../domain/text.js'
import { Avatar } from './Avatar.jsx'

export function PostCard({ post }) {
  return (
    <article className="post-card">
      <h2>
        <Link to={`/posts/${post.id}`}>{post.title}</Link>
      </h2>
      <p className="excerpt">{post.summary || excerpt(post.body)}</p>
      <p className="meta">
        <Avatar name={post.author.name} id={post.author.id} />
        <Link to={`/authors/${post.author.id}`}>{post.author.name}</Link>
        <span aria-hidden="true">·</span>
        <time dateTime={post.createdAt}>{formatDate(post.createdAt)}</time>
      </p>
    </article>
  )
}
