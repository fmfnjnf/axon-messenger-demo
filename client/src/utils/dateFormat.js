// Date helpers used to group messages into day-buckets in chat views.
// Pure functions — no React, no DOM access.

// "YYYY-MM-DD" key in the LOCAL timezone, used as the React list key
// for the date separator and to group consecutive messages.
export function toDateKey(d) {
  const date = typeof d === 'string' ? new Date(d) : d
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`
}

// Human-friendly label for the in-thread date separator pill.
//
// - Today / Yesterday are translated via i18n when `t` is provided.
// - Older dates render as "Day Month" only (day-of-week dropped on user
//   request — felt redundant inline with the actual numerical date).
// - The first character is capitalized so the label reads as a sentence
//   start: ru-RU lowercases month names ("27 апреля"), other locales
//   may already capitalize. toLocale handles both via the explicit
//   uppercase here.
export function formatDateSeparatorLabel(dateStr, locale, t) {
  const date = new Date(dateStr)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)

  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth()    === b.getMonth()    &&
    a.getDate()     === b.getDate()

  if (sameDay(date, today))     return t ? t('chat.today')     : 'Today'
  if (sameDay(date, yesterday)) return t ? t('chat.yesterday') : 'Yesterday'

  const formatted = date.toLocaleDateString(locale, {
    day:   'numeric',
    month: 'long',
  })
  return formatted.charAt(0).toUpperCase() + formatted.slice(1)
}
