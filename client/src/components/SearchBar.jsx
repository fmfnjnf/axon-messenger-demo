import { useState, useEffect, useRef, useCallback } from 'react'
import { apiSearchUsers } from '../api/users'
import { resolveAvatarUrl } from '../utils/avatar'

const DEBOUNCE_MS = 350

function Avatar({ user }) {
  const src = resolveAvatarUrl(user.avatar_url)
  if (src) {
    return (
      <img
        src={src}
        alt={user.full_name}
        className="w-9 h-9 rounded-full object-cover shrink-0"
      />
    )
  }
  const initials = (user.full_name || user.username || '?')
    .split(' ')
    .map(w => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
  return (
    <div className="w-9 h-9 rounded-full bg-blue-500 flex items-center justify-center shrink-0">
      <span className="text-white text-sm font-semibold">{initials}</span>
    </div>
  )
}

export default function SearchBar({ onSelect, placeholder = 'Search by name, @username or email…' }) {
  const [query, setQuery]     = useState('')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen]       = useState(false)

  const timerRef     = useRef(null)
  const containerRef = useRef(null)

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const doSearch = useCallback(async (q) => {
    if (!q.trim()) {
      setResults([])
      setOpen(false)
      return
    }
    setLoading(true)
    try {
      const { data } = await apiSearchUsers(q)
      setResults(data?.data ?? [])
      setOpen(true)
    } catch {
      setResults([])
    } finally {
      setLoading(false)
    }
  }, [])

  function handleChange(e) {
    const value = e.target.value
    setQuery(value)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => doSearch(value), DEBOUNCE_MS)
  }

  function handleSelect(user) {
    setQuery('')
    setResults([])
    setOpen(false)
    onSelect?.(user)
  }

  function handleKeyDown(e) {
    if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={containerRef} className="relative w-full max-w-md">
      {/* Input */}
      <div className="relative">
        <svg
          className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none"
          fill="none" stroke="currentColor" strokeWidth={2}
          viewBox="0 0 24 24"
        >
          <circle cx="11" cy="11" r="8" />
          <path strokeLinecap="round" d="M21 21l-4.35-4.35" />
        </svg>

        <input
          type="text"
          value={query}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder={placeholder}
          className="
            w-full pl-9 pr-9 py-2 rounded-xl
            bg-gray-100 dark:bg-gray-800
            text-gray-900 dark:text-gray-100
            placeholder-gray-400 dark:placeholder-gray-500
            border border-transparent focus:border-blue-500
            outline-none text-sm transition-colors
          "
        />

        {loading && (
          <svg
            className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-blue-500 animate-spin"
            fill="none" viewBox="0 0 24 24"
          >
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
          </svg>
        )}
      </div>

      {/* Dropdown */}
      {open && (
        <ul className="
          absolute z-50 mt-1 w-full
          bg-white dark:bg-gray-900
          border border-gray-200 dark:border-gray-700
          rounded-xl shadow-lg overflow-hidden
          max-h-72 overflow-y-auto
        ">
          {results.length === 0 ? (
            <li className="px-4 py-3 text-sm text-gray-400 text-center">No users found</li>
          ) : (
            results.map(user => (
              <li key={user.id}>
                <button
                  type="button"
                  onClick={() => handleSelect(user)}
                  className="
                    w-full flex items-center gap-3 px-4 py-2.5
                    hover:bg-gray-100 dark:hover:bg-gray-800
                    transition-colors text-left
                  "
                >
                  <Avatar user={user} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                      {user.full_name || user.username}
                    </p>
                    {user.username && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                        @{user.username}
                      </p>
                    )}
                  </div>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )
}
