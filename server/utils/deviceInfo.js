// Lightweight User-Agent + IP inspection for the Devices/Sessions feature.
// Intentionally zero-dependency — a hand-rolled regex parser covers the
// ~95 % of real-world UAs we care about (Chrome/Safari/Firefox/Edge on
// Windows/macOS/iOS/Android/Linux) without another npm package.
//
// Returns { browser, os, device_label, ip_address, location, user_agent }
// suitable for direct storage in the `sessions` table.

const geoip = require('geoip-lite')

function parseUserAgent(ua) {
  if (!ua || typeof ua !== 'string') {
    return { browser: null, os: null, device_label: 'Unknown device' }
  }

  // Browser — order matters: Edge/Opera sniff Chrome & Safari, so test
  // those first. Chromium-derived browsers surface as Chrome; not worth
  // the extra branches to distinguish Brave/Vivaldi for this feature.
  let browserName = null
  if      (/ edg\//i.test(ua))     browserName = 'Edge'
  else if (/ opr\//i.test(ua))     browserName = 'Opera'
  else if (/yabrowser/i.test(ua))  browserName = 'Yandex'
  else if (/firefox/i.test(ua))    browserName = 'Firefox'
  else if (/chrome/i.test(ua))     browserName = 'Chrome'
  else if (/safari/i.test(ua))     browserName = 'Safari'

  let browserVersion = null
  if (browserName) {
    // Match "Browser/12.34" — try the specific token first, then the
    // generic one (Chrome/Safari present in UAs of derivatives).
    const specific = new RegExp(`${browserName === 'Edge' ? 'edg' : browserName === 'Opera' ? 'opr' : browserName}\\/([0-9.]+)`, 'i')
    const m = ua.match(specific)
    browserVersion = m ? m[1].split('.')[0] : null
  }
  const browser = browserName ? (browserVersion ? `${browserName} ${browserVersion}` : browserName) : null

  // OS
  let os = null
  if      (/windows nt 10/i.test(ua))              os = 'Windows 10/11'
  else if (/windows nt/i.test(ua))                 os = 'Windows'
  else if (/ipad/i.test(ua))                       os = 'iPadOS'
  else if (/iphone|ipod/i.test(ua))                os = 'iOS'
  else if (/android/i.test(ua))                    os = 'Android'
  else if (/mac os x/i.test(ua))                   os = 'macOS'
  else if (/cros/i.test(ua))                       os = 'ChromeOS'
  else if (/linux/i.test(ua))                      os = 'Linux'

  // Device label: human-friendly summary for the Devices list row.
  let device_label
  if (os && browser) device_label = `${os} · ${browser}`
  else               device_label = os || browser || 'Unknown device'

  return { browser, os, device_label }
}

function getLocation(ip) {
  if (!ip) return null
  // Strip IPv6 prefix for IPv4-mapped addresses (::ffff:1.2.3.4)
  const clean = ip.startsWith('::ffff:') ? ip.slice(7) : ip
  // Dev-mode localhost and private ranges aren't in geoip-lite's DB —
  // return a friendly string so the UI isn't blank instead of "null".
  if (clean === '127.0.0.1' || clean === '::1' || clean.startsWith('192.168.') || clean.startsWith('10.') || clean === 'localhost') {
    return 'Local network'
  }
  const geo = geoip.lookup(clean)
  if (!geo) return null
  const parts = []
  if (geo.city)    parts.push(geo.city)
  if (geo.country) parts.push(geo.country)
  return parts.join(', ') || null
}

// Extract everything we need from an Express request in one shot — keeps
// controllers free of low-level header poking.
function getRequestContext(req) {
  const user_agent = (req.headers['user-agent'] || '').slice(0, 500)
  const { browser, os, device_label } = parseUserAgent(user_agent)
  // trust-proxy is set in index.js so req.ip is the real client IP.
  const ip_address = req.ip || null
  const location = getLocation(ip_address)
  return { user_agent, browser, os, device_label, ip_address, location }
}

module.exports = { parseUserAgent, getLocation, getRequestContext }
