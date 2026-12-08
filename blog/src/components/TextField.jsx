export function TextField({ label, error, id, ref, ...props }) {
  const fieldId = id || props.name
  const errorId = `${fieldId}-error`
  return (
    <div className="field">
      <label htmlFor={fieldId}>{label}</label>
      <input
        ref={ref}
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        {...props}
      />
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}
