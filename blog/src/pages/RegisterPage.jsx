import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import { Button } from '../components/Button.jsx'
import { TextField } from '../components/TextField.jsx'
import { limits } from '../domain/limits.js'
import { useTitle } from '../useTitle.js'

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

export function RegisterPage() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const nameRef = useRef(null)
  const emailRef = useRef(null)
  const passwordRef = useRef(null)
  useTitle('Register')

  function validate() {
    const next = {}
    if (!name.trim() || name.trim().length > limits.name) next.name = 'Enter a name.'
    if (!isEmail(email.trim())) next.email = 'Enter a valid email.'
    if (password.length < limits.password) next.password = `Use at least ${limits.password} characters.`
    return next
  }

  async function onSubmit(event) {
    event.preventDefault()
    const next = validate()
    setErrors(next)
    if (next.name) {
      nameRef.current?.focus()
      return
    }
    if (next.email) {
      emailRef.current?.focus()
      return
    }
    if (next.password) {
      passwordRef.current?.focus()
      return
    }
    setFormError('')
    setSubmitting(true)
    try {
      await register(name.trim(), email.trim(), password)
      navigate('/', { replace: true })
    } catch (error) {
      setFormError(error.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section>
      <header className="page-intro">
        <p className="kicker">Account</p>
        <h1>Create an account</h1>
        <p className="lede">The account is written to db.json. Another tab sees the same posts.</p>
      </header>
      <form className="stack" onSubmit={onSubmit} noValidate>
        {formError ? (
          <p className="form-error" role="alert">
            {formError}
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
            if (errors.name) setErrors((current) => ({ ...current, name: undefined }))
          }}
        />
        <TextField
          ref={emailRef}
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          error={errors.email}
          onChange={(event) => {
            setEmail(event.target.value)
            if (errors.email) setErrors((current) => ({ ...current, email: undefined }))
          }}
        />
        <TextField
          ref={passwordRef}
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={password}
          error={errors.password}
          onChange={(event) => {
            setPassword(event.target.value)
            if (errors.password) setErrors((current) => ({ ...current, password: undefined }))
          }}
        />
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create account'}
        </Button>
      </form>
      <p className="quiet">
        Already writing? <Link to="/login">Sign in</Link>
      </p>
    </section>
  )
}
