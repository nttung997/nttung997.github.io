import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client.js'
import { useResource } from '../api/useResource.js'
import { useAuth } from '../auth/AuthContext.jsx'
import { Avatar } from '../components/Avatar.jsx'
import { Button } from '../components/Button.jsx'
import { ErrorState, Loading } from '../components/Status.jsx'
import { TextArea } from '../components/TextArea.jsx'
import { limits } from '../domain/limits.js'
import { formatDate } from '../domain/text.js'
import { useTitle } from '../useTitle.js'

export function PostPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user, token } = useAuth()
  const postResource = useResource(`/api/posts/${id}`)
  const commentResource = useResource(`/api/posts/${id}/comments`)
  const post = postResource.data
  useTitle(post?.title || 'Post')

  async function removePost() {
    if (!window.confirm('Delete this post?')) return
    try {
      await api(`/api/posts/${id}`, { method: 'DELETE', token })
      navigate('/')
    } catch (error) {
      window.alert(error.message)
    }
  }

  return (
    <article>
      {postResource.status === 'loading' ? <Loading label="Loading post" /> : null}
      {postResource.status === 'error' ? (
        <ErrorState error={postResource.error} onRetry={() => postResource.reload().catch(() => {})} />
      ) : null}
      {post ? (
        <>
          <header className="page-intro">
            <p className="kicker">Note</p>
            <h1>{post.title}</h1>
            <p className="meta">
              <Avatar name={post.author.name} id={post.author.id} />
              <Link to={`/authors/${post.author.id}`}>{post.author.name}</Link>
              <span aria-hidden="true">·</span>
              <time dateTime={post.createdAt}>{formatDate(post.createdAt)}</time>
            </p>
          </header>
          {post.format === 'html' ? (
            <div className="prose" dangerouslySetInnerHTML={{ __html: post.body }} />
          ) : (
            <div className="prose prose-text">{post.body}</div>
          )}
          {user?.id === post.author.id ? (
            <div className="action-row">
              <Link className="btn btn-primary" to={`/posts/${post.id}/edit`}>
                Edit
              </Link>
              <Button variant="danger" onClick={removePost}>
                Delete
              </Button>
            </div>
          ) : null}
          <CommentSection
            user={user}
            token={token}
            comments={commentResource.data}
            status={commentResource.status}
            error={commentResource.error}
            onRetry={() => commentResource.reload().catch(() => {})}
            onChange={() => commentResource.reload({ keepData: true })}
            postId={post.id}
          />
        </>
      ) : null}
    </article>
  )
}

function CommentSection({ user, token, comments, status, error, onRetry, onChange, postId }) {
  return (
    <section className="comments" aria-labelledby="comments-heading">
      <h2 id="comments-heading">Comments</h2>
      {status === 'loading' && !comments ? <Loading label="Loading comments" /> : null}
      {status === 'error' && !comments ? <ErrorState error={error} onRetry={onRetry} /> : null}
      {comments && comments.length === 0 ? <p className="quiet">No comments yet.</p> : null}
      {comments && comments.length > 0 ? (
        <ul className="comment-list">
          {comments.map((comment) => (
            <CommentItem key={comment.id} comment={comment} user={user} token={token} onChange={onChange} />
          ))}
        </ul>
      ) : null}
      {user ? (
        <CommentForm token={token} postId={postId} onChange={onChange} />
      ) : (
        <p className="quiet">
          <Link to="/login">Sign in</Link> to leave a comment.
        </p>
      )}
    </section>
  )
}

function CommentItem({ comment, user, token, onChange }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function remove() {
    setPending(true)
    setError('')
    try {
      await api(`/api/comments/${comment.id}`, { method: 'DELETE', token })
      await onChange()
    } catch (err) {
      setError(err.message)
    } finally {
      setPending(false)
    }
  }

  return (
    <li className="comment">
      <p className="meta">
        <Avatar name={comment.author.name} id={comment.author.id} />
        <Link to={`/authors/${comment.author.id}`}>{comment.author.name}</Link>
        <span aria-hidden="true">·</span>
        <time dateTime={comment.createdAt}>{formatDate(comment.createdAt)}</time>
      </p>
      <p className="comment-body">{comment.body}</p>
      {user?.id === comment.author.id ? (
        <Button variant="ghost" onClick={remove} disabled={pending}>
          {pending ? 'Removing…' : 'Remove'}
        </Button>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  )
}

function CommentForm({ token, postId, onChange }) {
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const ref = useRef(null)

  async function onSubmit(event) {
    event.preventDefault()
    const text = body.trim()
    if (!text) {
      setError('Write a comment first.')
      ref.current?.focus()
      return
    }
    if (text.length > limits.comment) {
      setError(`Keep the comment under ${limits.comment} characters.`)
      ref.current?.focus()
      return
    }
    setError('')
    setFormError('')
    setSubmitting(true)
    try {
      await api(`/api/posts/${postId}/comments`, { method: 'POST', token, body: { body: text } })
      setBody('')
      await onChange()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="stack" onSubmit={onSubmit} noValidate>
      {formError ? (
        <p className="form-error" role="alert">
          {formError}
        </p>
      ) : null}
      <TextArea
        ref={ref}
        label="Comment"
        name="comment"
        rows={4}
        value={body}
        error={error}
        onChange={(event) => {
          setBody(event.target.value)
          if (error) setError('')
        }}
      />
      <Button type="submit" disabled={submitting}>
        {submitting ? 'Sending…' : 'Comment'}
      </Button>
    </form>
  )
}
