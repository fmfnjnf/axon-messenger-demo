import { BASE_URL } from '../api/axios'

/**
 * Resolves an avatar_url from the database to a fully-qualified URL.
 *
 * - Legacy `/uploads/photo_*` paths are rewritten to `/api/files/public/<name>`
 *   before being prefixed. Reverse proxies (Nginx) that only forward `/api/*`
 *   to the backend used to return 404 on `/uploads/*`, which showed up as a
 *   broken image after uploading a fresh photo from the gallery.
 * - Other `/uploads/` paths (non-photo legacy data) keep their original
 *   resolution so nothing else breaks.
 * - External http(s) URLs are returned as-is.
 * - null / undefined returns null (callers should render initials instead).
 *
 * @param {string|null|undefined} url  - The raw avatar_url from the DB / user object
 * @param {string|number} [bust]       - Optional cache-bust value (e.g. updated_at timestamp)
 * @returns {string|null}
 */
export function resolveAvatarUrl(url, bust) {
  if (!url) return null
  let resolved = url
  // Rewrite legacy /uploads/photo_*.jpg → /api/files/public/photo_*.jpg
  // so Nginx routes it through the API server.
  if (/^\/uploads\/photo_/.test(resolved)) {
    const filename = resolved.split('/').pop()
    resolved = `/api/files/public/${filename}`
  }
  if (resolved.startsWith('/')) {
    resolved = `${BASE_URL}${resolved}`
  }
  if (bust) resolved += `${resolved.includes('?') ? '&' : '?'}t=${bust}`
  return resolved
}

// First-character bucket → CSS class name. The classes (avatar-a..f)
// are defined in index.css and provide the gradient backgrounds shown
// behind initials when no photo is available.
const AVATAR_CLASSES = ['avatar-a', 'avatar-b', 'avatar-c', 'avatar-d', 'avatar-e', 'avatar-f']

export function avatarClass(name) {
  if (!name) return AVATAR_CLASSES[0]
  return AVATAR_CLASSES[name.charCodeAt(0) % AVATAR_CLASSES.length]
}

// First letter of each whitespace-separated token, ≤2 chars, uppercased.
// "Иван Петров" → "ИП", "alice" → "A", "" / null → "?".
export function getInitials(name) {
  if (!name) return '?'
  return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
}
