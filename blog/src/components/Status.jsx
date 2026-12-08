import { Button } from './Button.jsx'

export function Loading({ label = 'Loading' }) {
  return (
    <p className="status" role="status">
      {label}…
    </p>
  )
}

export function EmptyState({ children }) {
  return <p className="status">{children}</p>
}

export function ErrorState({ error, onRetry }) {
  return (
    <div className="status status-error" role="alert">
      <p>{error?.message || 'Something went wrong.'}</p>
      {onRetry ? (
        <Button variant="ghost" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  )
}
