// Renders text with every occurrence of `query` wrapped in a yellow <mark>.
// Empty query → plain span passthrough. Regex special chars in `query`
// are escaped so the user can search for ".", "(" etc. literally.
export default function HighlightMatch({ text, query }) {
  if (!text || !query.trim()) return <span>{text || ''}</span>
  const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts   = text.split(new RegExp(`(${escaped})`, 'gi'))
  return (
    <span>
      {parts.map((part, i) =>
        i % 2 === 1
          ? <mark key={i} style={{ background: 'rgba(234,179,8,0.28)', color: 'inherit', borderRadius: 2, padding: '0 1px' }}>{part}</mark>
          : <span key={i}>{part}</span>
      )}
    </span>
  )
}
