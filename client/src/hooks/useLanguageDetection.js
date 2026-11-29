import { useEffect } from 'react'
import i18n from '../i18n'

/**
 * Continuous IP-based language detection for *unregistered* users.
 *
 * Behaviour:
 *   • Authenticated users → never touched. Their stored preference
 *     (localStorage `i18nextLng`) persists between sessions and is
 *     fully under their control via the in-app language switcher.
 *   • Unauthenticated users → on the first load of each browser
 *     session we ask the geo service for the visitor's country and
 *     force the language accordingly:
 *       country === 'RU' → 'ru'
 *       otherwise        → 'en'
 *     The result is cached in sessionStorage, so route changes within
 *     the same tab don't re-hit the API. Closing the tab clears the
 *     cache; next session re-detects — that's how a guest who moves
 *     between RU and IE gets the new language on their next visit.
 *   • Manual language switcher (footer / form-top buttons) still works
 *     for the current session — it just doesn't survive the next new
 *     session for guests, since geo detection runs again.
 *   • Network failure → fall back silently to whatever i18n already
 *     resolved (localStorage / navigator). Better than blanking.
 *
 * Why api.country.is and not ipapi.co:
 *   ipapi.co's free tier returns 429 Too Many Requests once the IP
 *   exhausts its daily quota AND it doesn't ship CORS headers on
 *   error responses, so the browser surfaces the failure as a CORS
 *   error rather than a clean "rate limited" rejection. api.country.is
 *   is documented as CORS-enabled, no-auth, no-rate-limit, and returns
 *   only the two fields we actually need: { ip, country }.
 */

const SESSION_KEY = 'axon:geo:country'

async function detectCountry() {
  const cached = sessionStorage.getItem(SESSION_KEY)
  if (cached) return cached

  try {
    const res = await fetch('https://api.country.is')
    if (!res.ok) return null
    const data = await res.json()
    const code = typeof data?.country === 'string' ? data.country : null
    if (code) sessionStorage.setItem(SESSION_KEY, code)
    return code
  } catch (_) {
    return null
  }
}

export function useLanguageDetection(isAuthenticated, authLoading) {
  useEffect(() => {
    if (authLoading || isAuthenticated) return

    let cancelled = false
    detectCountry().then((country) => {
      if (cancelled || !country) return
      const target = country === 'RU' ? 'ru' : 'en'
      if (i18n.language !== target) i18n.changeLanguage(target)
    })
    return () => { cancelled = true }
  }, [isAuthenticated, authLoading])
}
