import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client.js'
import { useAuth } from '../auth/AuthContext.jsx'
import { Button } from '../components/Button.jsx'
import { TextArea } from '../components/TextArea.jsx'
import { TextField } from '../components/TextField.jsx'
import { limits } from '../domain/limits.js'
import { useTitle } from '../useTitle.js'

export function PostEditor({ initial, postId }) {
  const isEdit = Boolean(postId)
  const navigate = useNavigate()
  const { token } = useAuth()
  const [title, setTitle] = useState(initial.title)
  const [body, setBody] = useState(initial.body)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const titleRef = useRef(null)
  const bodyRef = useRef(null)
  useTitle(isEdit ? 'Edit post' : 'New post')

  function validate() {
    const next = {}
    const nextTitle = title.trim()
    const nextBody = body.trim()
    if (!nextTitle) next.title = 'Enter a title.'
    else if (nextTitle.length > limits.title) next.title = `Keep the title under ${limits.title} characters.`
    if (!nextBody) next.body = 'Write the post before saving.'
    else if (nextBody.length > limits.body) next.body = `Keep the post under ${limits.body} characters.`
    return next
  }

  async function onSubmit(event) {
    event.preventDefault()
    const next = validate()
    setErrors(next)
    if (next.title) {
      titleRef.current?.focus()
      return
    }
    if (next.body) {
      bodyRef.current?.focus()
      return
    }
    setFormError('')
    setSubmitting(true)
    try {
      const saved = await api(isEdit ? `/api/posts/${postId}` : '/api/posts', {
        method: isEdit ? 'PATCH' : 'POST',
        token,
        body: { title: title.trim(), body: body.trim(), format: initial.format || 'text' },
      })
      navigate(`/posts/${saved.id}`)
    } catch (error) {
      setFormError(error.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section>
      <header className="page-intro">
        <p className="kicker">{isEdit ? 'Revision' : 'New note'}</p>
        <h1>{isEdit ? 'Edit post' : 'Write a post'}</h1>
      </header>
      <form className="stack" onSubmit={onSubmit} noValidate>
        {formError ? (
          <p className="form-error" role="alert">
            {formError}
          </p>
        ) : null}
        <TextField
          ref={titleRef}
          label="Title"
          name="title"
          value={title}
          error={errors.title}
          maxLength={limits.title}
          onChange={(event) => {
            setTitle(event.target.value)
            if (errors.title) setErrors((current) => ({ ...current, title: undefined }))
          }}
        />
        <TextArea
          ref={bodyRef}
          label="Body"
          name="body"
          rows={12}
          value={body}
          error={errors.body}
          onChange={(event) => {
            setBody(event.target.value)
            if (errors.body) setErrors((current) => ({ ...current, body: undefined }))
          }}
        />
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Saving…' : 'Save post'}
        </Button>
      </form>
    </section>
  )
}
