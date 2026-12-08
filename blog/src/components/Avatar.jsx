const palette = ['#16473a', '#9a3412', '#1e3a5f', '#6b3f2a']

function colorFor(seed) {
  let index = 0
  for (const char of seed) index = (index + char.charCodeAt(0)) % palette.length
  return palette[index]
}

export function Avatar({ name, id }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
  return (
    <span className="avatar" style={{ background: colorFor(id || name) }} aria-hidden="true">
      {initials || '?'}
    </span>
  )
}
