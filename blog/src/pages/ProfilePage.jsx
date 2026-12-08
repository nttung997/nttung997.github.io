import { useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext.jsx'
import { api } from '../api/client.js'
import { Button } from '../components/Button.jsx'
import { TextArea } from '../components/TextArea.jsx'
import { TextField } from '../components/TextField.jsx'
import { limits } from '../domain/limits.js'
import { useTitle } from '../useTitle.js'

export function ProfilePage() {
  const { user, token, updateUser } = useAuth()
  const [name, setName] = useState(user?.name ?? '')
  const [bio, setBio] = useState(user?.bio ?? '')
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [saved, setSaved] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const nameRef = useRef(null)
  const bioRef = useRef(null)
  useTitle('Profile')

  async function onSubmit(event) {
    event.preventDefault()
    const next = {}
    const nextName = name.trim()
    const nextBio = bio.trim()
    if (!nextName || nextName.length > limits.name) next.name = 'Enter a name.'
    if (nextBio.length > limits.bio) next.bio = `Keep the bio under ${limits.bio} characters.`
    setErrors(next)
    setSaved(false)
    if (next.name) {
      nameRef.current?.focus()
      return
    }
    if (next.bio) {
      bioRef.current?.focus()
      return
    }
    setFormError('')
    setSubmitting(true)
    try {
      const nextUser = await api('/api/profile', {
        method: 'PATCH',
        token,
        body: { name: nextName, bio: nextBio },
      })
      updateUser(nextUser)
      setSaved(true)
    } catch (error) {
      setFormError(error.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section>
      <header className="page-intro">
        <p className="kicker">Profile</p>
        <h1>Your desk</h1>
        <p className="lede">
          Email stays the login: <span className="mono">{user?.email}</span>
        </p>
      </header>
      <form className="stack" onSubmit={onSubmit} noValidate>
        {formError ? (
          <p className="form-error" role="alert">
            {formError}
          </p>
        ) : null}
        {saved ? (
          <p className="form-note" role="status">
            Saved.
          </p>
        ) : null}
        <TextField
          ref={nameRef}
          label="Name"
          name="name"
          autoComplete="name"
          value={name}
          error={errors.name}
          maxLength={limits.name}
          onChange={(event) => {
            setName(event.target.value)
            setSaved(false)
            if (errors.name) setErrors((current) => ({ ...current, name: undefined }))
          }}
        />
        <TextArea
          ref={bioRef}
          label="Bio"
          name="bio"
          rows={5}
          value={bio}
          error={errors.bio}
          maxLength={limits.bio}
          onChange={(event) => {
            setBio(event.target.value)
            setSaved(false)
            if (errors.bio) setErrors((current) => ({ ...current, bio: undefined }))
          }}
        />
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Saving…' : 'Save profile'}
        </Button>
      </form>
    </section>
  )
}
