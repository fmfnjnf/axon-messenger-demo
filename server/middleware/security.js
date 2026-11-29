// securityHeaders — helmet wrapper with a CSP tuned for MAX.
//
// Must run EARLY in the middleware chain (before cors / body parsers)
// so response headers are attached even when later middleware 4xx's
// the request.
//
// CSP notes:
//   • 'self' covers the Vite-built bundle served by whatever hosts the
//     SPA in production; API calls / socket connections go to apiUrl
//     which is passed through connect-src explicitly.
//   • 'unsafe-inline' on style-src is intentional: React's `style={{…}}`
//     prop sets inline styles on the DOM node, which would be blocked
//     by a strict style-src otherwise. Long-term fix is to migrate the
//     many inline `style` objects to Tailwind classes or CSS modules.
//   • 'unsafe-eval' is deliberately NOT allowed. Vite's production
//     build doesn't need it, and allowing it would undercut the whole
//     defence against the localStorage-stored access token.
//   • imgSrc permits data: and blob: because the composer creates blob
//     URLs for image previews before upload, and avatars occasionally
//     come through as data: URIs.
//   • mediaSrc permits blob: so HoldToRecord can preview recorded
//     voice / video notes locally before sending.
//   • frameAncestors 'none' blocks clickjacking.
//
// crossOriginEmbedderPolicy is turned off because /uploads audio
// elements break under COEP without a matching CORP header, which
// we can't easily add to multer static serving yet.

const helmet = require('helmet');

function buildCsp() {
  const apiUrl   = process.env.PUBLIC_API_URL || process.env.CLIENT_URL || '';
  const wsUrl    = apiUrl ? apiUrl.replace(/^http/, 'ws') : '';

  // Always include 'self'; add the configured API host only when set so
  // we don't emit empty directives that browsers interpret oddly.
  const connectSrc = ["'self'"]
  // imgSrc: covers avatars, thumbnails, composer previews (blob:),
  // and any data-URI icons that ship inline with the bundle.
  const imgSrc     = ["'self'", 'data:', 'blob:']
  // mediaSrc: covers the HTML5 <audio>/<video> elements used by voice
  // notes, video circles and generic media attachments. blob: for
  // freshly recorded content that hasn't been uploaded yet; data: for
  // edge cases like SVG sprites served as media.
  const mediaSrc   = ["'self'", 'data:', 'blob:']

  if (apiUrl) {
    connectSrc.push(apiUrl)
    imgSrc.push(apiUrl)
    mediaSrc.push(apiUrl)
  }
  if (wsUrl) {
    connectSrc.push(wsUrl)
    // wss: only added when apiUrl happens to be https — `replace` above
    // turns https→wss and http→ws, so wsUrl already covers both.
  }

  return {
    useDefaults: true,
    directives: {
      defaultSrc:  ["'self'"],
      scriptSrc:   ["'self'"],
      styleSrc:    ["'self'", "'unsafe-inline'"],
      imgSrc,
      mediaSrc,
      connectSrc,
      fontSrc:     ["'self'", 'data:'],
      objectSrc:   ["'none'"],
      // frameSrc: blob: is required by FilePreviewModal — PDF preview
      // loads the file into an <iframe> via a blob: URL so auth-gated
      // downloads can be previewed without exposing the raw /uploads
      // path. Without blob: listed here, the iframe would be blocked
      // by the default-src fallback.
      frameSrc:    ["'self'", 'blob:'],
      frameAncestors: ["'none'"],
      baseUri:     ["'self'"],
      formAction:  ["'self'"],
    },
  }
}

module.exports = function securityHeaders() {
  return helmet({
    contentSecurityPolicy:        buildCsp(),
    crossOriginEmbedderPolicy:    false,
    crossOriginResourcePolicy:    { policy: 'cross-origin' },
    hsts:                         { maxAge: 31536000, includeSubDomains: true, preload: false },
    referrerPolicy:               { policy: 'strict-origin-when-cross-origin' },
    // X-Frame-Options: DENY is set automatically by helmet
    // X-Content-Type-Options: nosniff — default
  })
}
