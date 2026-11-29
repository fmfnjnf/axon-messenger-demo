// Returns a ≤maxLen-char snippet centred around the first occurrence of
// `query`. Falls back to the head of the text if the query isn't found.
// Adds horizontal ellipses on whichever sides got truncated.
export function getSnippet(text, query, maxLen = 80) {
  if (!text) return ''
  if (text.length <= maxLen) return text
  const idx = text.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return text.slice(0, maxLen) + '…'
  const start = Math.max(0, idx - 30)
  const end   = Math.min(text.length, idx + query.length + 50)
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}
