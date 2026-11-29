// LinkPreviewCard — Open Graph preview rendered below a chat message.
//
// Asks the server for og:title / og:description / og:image. The
// server handles fetching, parsing, SSRF guards, and caching, so this
// component stays dumb: render a loading skeleton, a filled card on
// success, or nothing at all when the remote gives us no useful meta.
//
// Lazy by IntersectionObserver: on the first open of a long chat with
// 50 URL-carrying messages we used to fire 50 fetches up front — the
// network waterfall alone froze mobile scrolling. Now each card only
// hits the server once it scrolls into view (root margin 200px so the
// preview is ready by the time the user actually sees it). The OG
// image is rendered as a real <img loading="lazy"> rather than a CSS
// background so the browser defers the image download too.

import { useEffect, useRef, useState } from 'react'
import { apiGetLinkPreview } from '../api/linkPreview'

const MAX_TITLE_LEN = 120
const MAX_DESC_LEN  = 240

// Start fetching when the card is within this margin of the viewport.
// Large enough that the preview usually finishes loading before the
// user scrolls it fully into view, small enough that messages still
// far below the fold don't queue a request.
const IO_ROOT_MARGIN = '200px 0px'

function clip(s, n) {
  if (!s) return ''
  const t = s.trim()
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

// Parents must render this with `key={url}` so prop changes remount the
// component cleanly. That lets us keep all state initialisation at
// construction time and avoid synchronous setState inside the effect
// body (React 19 lint flags that pattern).
export default function LinkPreviewCard({ url, onOpen }) {
  const [data,    setData]    = useState(null)    // { title, description, image, site_name } | null
  const [loading, setLoading] = useState(true)
  const [failed,  setFailed]  = useState(false)
  // Lazy init: if the browser has no IntersectionObserver (very old
  // environments) we start visible=true so the card still fetches.
  // This avoids the React 19 "setState in effect body" lint that
  // triggers when we try to flip the flag synchronously inside the
  // observer setup effect.
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const hostRef = useRef(null)

  // IntersectionObserver — set visible=true the first time we cross
  // the viewport margin, then unobserve so the observer doesn't keep
  // firing on subsequent scroll. Only runs when IO is available AND
  // we aren't already visible (no-op short-circuit in the fallback).
  useEffect(() => {
    if (visible) return
    const el = hostRef.current
    if (!el) return
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          setVisible(true)
          io.disconnect()
          break
        }
      }
    }, { rootMargin: IO_ROOT_MARGIN, threshold: 0 })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])

  // Fetch only once the card has been seen. `visible` flips once and
  // stays true — the effect runs at most twice total (initial + when
  // visibility flips).
  useEffect(() => {
    if (!visible) return
    let alive = true

    apiGetLinkPreview(url)
      .then(res => {
        if (!alive) return
        const d = res?.data?.data
        // If the server couldn't scrape anything useful (no title AND
        // no description AND no image), skip the card entirely — a
        // blank box is worse than nothing.
        if (!d || (!d.title && !d.description && !d.image)) {
          setFailed(true)
        } else {
          setData(d)
        }
      })
      .catch(() => { if (alive) setFailed(true) })
      .finally(() => { if (alive) setLoading(false) })

    return () => { alive = false }
  }, [visible, url])

  // While off-screen, keep a 1px sentinel so the observer has something
  // to watch. Once fetched+ready, render the real card. Between the
  // two we render nothing — previews are enhancements, not load-
  // blocking UI, and a skeleton would add visual noise on every
  // incoming URL message.
  if (loading || failed || !data) {
    return <div ref={hostRef} aria-hidden style={{ height: 1, width: 1 }} />
  }

  const title    = clip(data.title, MAX_TITLE_LEN)
  const desc     = clip(data.description, MAX_DESC_LEN)
  const image    = data.image || null
  const siteName = data.site_name || hostOf(url)

  return (
    <div
      ref={hostRef}
      className="mt-2 rounded-xl overflow-hidden cursor-pointer transition-opacity hover:opacity-90"
      style={{
        border: '1px solid var(--border)',
        background: 'var(--surface-3)',
        maxWidth: 360,
        borderLeft: '3px solid var(--accent)',
      }}
      onClick={() => onOpen?.(url)}
      title={url}
    >
      {image && (
        // Real <img> instead of a CSS background so the browser respects
        // loading="lazy". Backgrounds bypass the lazy-loading heuristic
        // and fetch immediately on style evaluation.
        <img
          src={image}
          alt=""
          loading="lazy"
          decoding="async"
          style={{
            display: 'block',
            width: '100%',
            aspectRatio: '1.91 / 1', // Open Graph spec default — 1200×630
            objectFit: 'cover',
            background: 'var(--surface-2)',
          }}
          onError={(e) => { e.currentTarget.style.display = 'none' }}
        />
      )}
      <div className="px-3 py-2.5 flex flex-col gap-1">
        {siteName && (
          <p style={{
            fontSize: 10, color: 'var(--text-3)',
            textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600,
          }}>
            {siteName}
          </p>
        )}
        {title && (
          <p style={{
            fontSize: 13, color: 'var(--text-1)',
            fontWeight: 600, lineHeight: 1.35,
          }}>
            {title}
          </p>
        )}
        {desc && (
          <p style={{
            fontSize: 12, color: 'var(--text-3)',
            lineHeight: 1.45,
          }}>
            {desc}
          </p>
        )}
      </div>
    </div>
  )
}
