import { memo, useRef, useState, useMemo } from 'react'
import { createPortal } from 'react-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import LinkPreviewCard from './LinkPreviewCard'

// ── Fenced code block — IDE-card style with header toolbar ─────────────────
//
// Layout:
//   ┌──────────────────────────────────────────┐
//   │  { }  JAVASCRIPT              [ Copy ]   │  32-px header
//   ├──────────────────────────────────────────┤
//   │  function hello() {                      │
//   │    console.log('world')                  │  body = <pre> w/ hljs
//   │  }                                       │
//   └──────────────────────────────────────────┘
//
// The old design hovered a lone icon in the corner, which was easy to
// miss and looked like a random tooltip. Splitting the card into a
// header + body gives the block a proper "cell in a message" identity
// and makes room for a language label + labelled Copy action.
//
// Language detection: rehype-highlight stamps the rendered <code>
// element with `className="language-xxx hljs"`. We read that off the
// React child so the header chip matches whatever highlight.js picked
// (manually tagged fence OR auto-detected).
//
// Text capture for copy: textContent on the <pre> DOM node. That ignores
// highlight.js span wrappers and gives the verbatim source.

const COPY_FEEDBACK_MS = 1800

function IconCopy() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}
function IconCheck() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}
function IconCodeBraces() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 4a3 3 0 0 0-3 3v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a3 3 0 0 0 3 3" />
      <path d="M16 4a3 3 0 0 1 3 3v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a3 3 0 0 1-3 3" />
    </svg>
  )
}

async function copyTextToClipboard(text) {
  // Preferred: Clipboard API. Requires secure context (https / localhost).
  if (navigator?.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true } catch { /* fall through */ }
  }
  // Fallback for http:// dev: temp textarea + execCommand. execCommand is
  // deprecated but still widely supported and the only option outside a
  // secure context.
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-1000px'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

// Pull the language slug out of the rendered <code>'s className.
// rehype-highlight stamps `language-xxx hljs` onto the child element;
// when detection is off OR the fence was bare, we fall back to null
// and render a neutral "CODE" chip.
function detectLanguage(children) {
  const first = Array.isArray(children) ? children[0] : children
  const cls = first?.props?.className || ''
  const m = cls.match(/language-([a-zA-Z0-9+#_-]+)/)
  if (!m) return null
  // Prettify common aliases for the header chip only — the className
  // on the <code> stays as-is so hljs keeps colouring correctly.
  const raw = m[1].toLowerCase()
  const pretty = {
    js: 'JavaScript', jsx: 'JSX',
    ts: 'TypeScript', tsx: 'TSX',
    py: 'Python', rb: 'Ruby', rs: 'Rust', go: 'Go',
    sh: 'Shell', bash: 'Bash', zsh: 'Zsh',
    yml: 'YAML', yaml: 'YAML', md: 'Markdown',
  }[raw]
  return pretty || raw.charAt(0).toUpperCase() + raw.slice(1)
}

function CodeBlock({ children }) {
  const preRef = useRef(null)
  const [copied, setCopied] = useState(false)
  const timerRef = useRef(null)
  const lang = detectLanguage(children)

  const handleCopy = async (e) => {
    e.preventDefault()
    e.stopPropagation()
    const text = preRef.current?.textContent ?? ''
    if (!text) return
    const ok = await copyTextToClipboard(text)
    if (!ok) return
    setCopied(true)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
  }

  return (
    <div
      style={{
        margin: '8px 0',
        // Slightly lifted surface with a hairline border — reads as a
        // "card inside the bubble" rather than another inline blockquote.
        background: '#0d1117',
        borderRadius: 12,
        overflow: 'hidden',
        // Belt-and-braces: the MessageBubble flex wrapper already has
        // `min-w-0` so 62%-maxWidth wins over content, but an explicit
        // maxWidth here stops long unbreakable code lines from blowing
        // the card past its parent on any surface that reuses RichText.
        maxWidth: '100%',
        border: '1px solid rgba(255,255,255,0.08)',
        boxShadow: '0 6px 18px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.04)',
      }}
    >
      {/* Header toolbar — language chip on the left, Copy on the right.
          Slight gradient + divider reads as a cmd-line prompt row without
          going full-on macOS traffic-light decorative. */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 8px 6px 10px',
          minHeight: 34,
          background: 'linear-gradient(180deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0.015) 100%)',
          borderBottom: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            className="flex items-center justify-center shrink-0"
            style={{
              width: 18, height: 18,
              borderRadius: 5,
              background: 'rgba(91,124,246,0.18)',
              color: 'var(--accent-hi)',
            }}
            aria-hidden
          >
            <IconCodeBraces />
          </span>
          <span
            className="truncate"
            style={{
              fontSize: 10.5,
              fontWeight: 700,
              color: 'rgba(255,255,255,0.6)',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            }}
          >
            {lang || 'Code'}
          </span>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          title={copied ? 'Скопировано' : 'Скопировать код'}
          aria-label={copied ? 'Скопировано' : 'Скопировать код'}
          className="shrink-0"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            padding: '4px 9px',
            height: 24,
            borderRadius: 6,
            border: '1px solid rgba(255,255,255,0.08)',
            background: copied ? 'rgba(52,211,153,0.18)' : 'rgba(255,255,255,0.06)',
            color:      copied ? '#34d399'               : 'rgba(255,255,255,0.78)',
            cursor: 'pointer',
            fontSize: 10.5,
            fontWeight: 600,
            letterSpacing: '0.03em',
            fontFamily: 'var(--font-ui)',
            transition: 'background 0.15s, color 0.15s, transform 0.12s, border-color 0.15s',
          }}
          onMouseEnter={e => {
            if (copied) return
            e.currentTarget.style.background = 'rgba(255,255,255,0.12)'
            e.currentTarget.style.color = '#fff'
            e.currentTarget.style.borderColor = 'rgba(255,255,255,0.14)'
          }}
          onMouseLeave={e => {
            if (copied) return
            e.currentTarget.style.background = 'rgba(255,255,255,0.06)'
            e.currentTarget.style.color = 'rgba(255,255,255,0.78)'
            e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'
          }}
          onMouseDown={e => { e.currentTarget.style.transform = 'scale(0.96)' }}
          onMouseUp={e => { e.currentTarget.style.transform = 'scale(1)' }}
        >
          {copied ? <IconCheck /> : <IconCopy />}
          <span>{copied ? 'Скопировано' : 'Копировать'}</span>
        </button>
      </div>

      {/* Body — hljs-themed <pre>. Matching bg to #0d1117 (github-dark)
          so the hljs tokens blend seamlessly; our wrapper provides the
          frame and the code area stays consistent with the editor feel
          users expect from IDE + docs screenshots. */}
      <pre
        ref={preRef}
        style={{
          margin: 0,
          padding: '12px 14px',
          // Explicit box-sizing — the global reset already covers this
          // for every element, but declaring it here means padding + any
          // future border don't unexpectedly widen the pre past its card.
          boxSizing: 'border-box',
          // `overflow-x: auto` only produces a scrollbar when the pre's
          // own width is constrained — otherwise the pre grows to fit
          // its longest unbroken line. `maxWidth: '100%'` pins it to the
          // card.
          maxWidth: '100%',
          // `pre-wrap` breaks lines at natural whitespace while keeping
          // indentation intact. Combined with `overflowWrap: anywhere`
          // it also breaks inside monster tokens (64-char hashes, long
          // URLs) so a single unbreakable word can't force horizontal
          // scroll. Horizontal `overflow-x: auto` below stays as a
          // belt-and-braces fallback for pathological inputs.
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          wordBreak: 'break-word',
          overflowX: 'auto',
          overscrollBehaviorX: 'contain',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 12.5,
          lineHeight: 1.6,
          background: 'transparent',
        }}
      >
        {children}
      </pre>
    </div>
  )
}

// ── URL helpers (used for YouTube/preview detection) ───────────────────────

const URL_REGEX = /(https?:\/\/[^\s<>"']+)/i

function firstUrl(text) {
  if (!text) return null
  const m = text.match(URL_REGEX)
  if (!m) return null
  return m[0].replace(/[.,!?;:'")\]>]+$/, '')
}

function extractYouTubeId(url) {
  const m = url.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/
  )
  return m?.[1] ?? null
}

function isInternal(url) {
  try { return new URL(url).origin === window.location.origin } catch { return false }
}

function truncateUrl(url, maxLen = 40) {
  if (url.length <= maxLen) return url
  return url.slice(0, maxLen) + '…'
}

// ── External link confirmation modal ────────────────────────────────────────

function ExternalLinkModal({ url, onClose }) {
  const handleOpen = () => {
    window.open(url, '_blank', 'noopener,noreferrer')
    onClose()
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="rounded-2xl flex flex-col gap-4 max-w-sm w-full p-5"
        style={{
          background: 'var(--surface-2)',
          border: '1px solid var(--border-md)',
          boxShadow: '0 24px 48px rgba(0,0,0,0.5)',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--accent-lo)' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-hi)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
            </svg>
          </div>
          <div>
            <p style={{ color: 'var(--text-1)', fontWeight: 600, fontSize: 14 }}>Leaving AXON</p>
            <p style={{ color: 'var(--text-3)', fontSize: 12 }}>This link opens an external site</p>
          </div>
        </div>

        <div
          className="rounded-xl px-3 py-2.5 break-all"
          style={{ background: 'var(--surface-3)', border: '1px solid var(--border)' }}
        >
          <p style={{ color: 'var(--text-2)', fontSize: 12, lineHeight: 1.5 }}>{url}</p>
        </div>

        <div className="flex gap-2.5">
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-xl text-sm font-medium transition-opacity hover:opacity-70"
            style={{ background: 'var(--surface-3)', color: 'var(--text-2)', border: '1px solid var(--border)' }}
          >
            Cancel
          </button>
          <button
            onClick={handleOpen}
            className="flex-1 py-2 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90"
            style={{ background: 'var(--accent)' }}
          >
            Open link
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ── YouTube preview card ─────────────────────────────────────────────────────

function YouTubePreview({ videoId, url, onOpen }) {
  return (
    <div
      className="mt-2 rounded-xl overflow-hidden cursor-pointer transition-opacity hover:opacity-90"
      style={{ border: '1px solid var(--border)', background: 'var(--surface-3)', maxWidth: 320 }}
      onClick={() => onOpen(url)}
      title="Open on YouTube"
    >
      <div className="relative">
        <img
          src={`https://img.youtube.com/vi/${videoId}/mqdefault.jpg`}
          alt="YouTube preview"
          className="w-full block"
        />
        <div
          className="absolute inset-0 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,0.35)' }}
        >
          <div
            className="w-11 h-11 rounded-full flex items-center justify-center"
            style={{ background: '#FF0000', boxShadow: '0 2px 12px rgba(0,0,0,0.5)' }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="white">
              <polygon points="5,3 19,12 5,21" />
            </svg>
          </div>
        </div>
      </div>
      <div className="px-3 py-2">
        <p style={{ fontSize: 11, color: 'var(--text-3)', lineHeight: 1.4 }}>
          {truncateUrl(url, 50)}
        </p>
      </div>
    </div>
  )
}

// ── Markdown component overrides ─────────────────────────────────────────────
// react-markdown passes a {node, children, className, ...} prop bag to each
// override. We touch only what we need to restyle; everything else cascades.

function makeComponents(onLinkClick, tail) {
  return {
    // Paragraphs: inherit message-bubble line-height, strip default margin.
    // A chat message is usually one paragraph; we don't want a page-style
    // top/bottom spacer around it.
    //
    // `tail` (when supplied by the caller) is appended at the END of the
    // paragraph's inline content. Used by MessageBubble to plant a
    // float-right timestamp pill inline with the last line of text —
    // CSS float pulls it to the right edge of the last line, exactly like
    // Telegram. Caller is responsible for only passing `tail` when the
    // message is a single text paragraph (markdown blocks would render
    // the tail multiple times otherwise).
    p: ({ children }) => (
      <p style={{ margin: 0, lineHeight: 'var(--lh-msg)' }}>
        {children}
        {tail}
      </p>
    ),

    // Links: preserve the old behaviour — external URLs route through the
    // confirmation modal, internal URLs open directly, YouTube URLs get
    // a separate preview card rendered by the parent.
    a: ({ href, children }) => (
      <a
        href={href}
        onClick={(e) => { e.preventDefault(); onLinkClick(href) }}
        style={{
          color: 'var(--accent-hi)',
          textDecoration: 'underline',
          textUnderlineOffset: '2px',
          wordBreak: 'break-all',
        }}
      >
        {children}
      </a>
    ),

    // Inline code vs fenced code block. react-markdown + rehype-highlight
    // emits the block variant with className="language-xxx hljs" — we
    // detect the language class to distinguish.
    code: ({ inline, className, children, ...rest }) => {
      const cls = className || ''
      // `inline` is passed as true for backtick spans, false for fences.
      // Some versions of react-markdown don't set `inline`; fall back to
      // checking whether a `language-*` class is present.
      const isBlock = inline === false || cls.includes('language-')
      if (!isBlock) {
        return (
          <code
            style={{
              background: 'rgba(255,255,255,0.08)',
              border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: 4,
              padding: '1px 5px',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: '0.92em',
            }}
            {...rest}
          >
            {children}
          </code>
        )
      }
      // Block: drop rehype-highlight's already-classified children straight
      // through so the hljs CSS theme colours them.
      return <code className={cls} {...rest}>{children}</code>
    },

    // Code block wrapper — dedicated component so it can own the
    // copy-button state without making the rest of the components
    // factory stateful.
    pre: CodeBlock,

    // Block quotes — simple left-border styling that matches accent.
    blockquote: ({ children }) => (
      <blockquote
        style={{
          margin: '4px 0',
          padding: '2px 10px',
          borderLeft: '3px solid var(--accent)',
          color: 'var(--text-2)',
          background: 'rgba(91,124,246,0.08)',
          borderRadius: '0 6px 6px 0',
        }}
      >
        {children}
      </blockquote>
    ),

    // Headings: flatten to bold spans. A chat message doesn't want an h1.
    h1: ({ children }) => <strong style={{ fontSize: '1.08em' }}>{children}</strong>,
    h2: ({ children }) => <strong style={{ fontSize: '1.05em' }}>{children}</strong>,
    h3: ({ children }) => <strong>{children}</strong>,
    h4: ({ children }) => <strong>{children}</strong>,
    h5: ({ children }) => <strong>{children}</strong>,
    h6: ({ children }) => <strong>{children}</strong>,

    // Lists — slightly tighter vertical rhythm than default.
    ul: ({ children }) => (
      <ul style={{ margin: '4px 0', paddingLeft: 20 }}>{children}</ul>
    ),
    ol: ({ children }) => (
      <ol style={{ margin: '4px 0', paddingLeft: 20 }}>{children}</ol>
    ),
    li: ({ children }) => (
      <li style={{ margin: '1px 0' }}>{children}</li>
    ),

    // We deliberately disable raw <img> rendering — markdown images come
    // from user input and could be used for tracking pixels. Files are
    // uploaded through the composer attach flow, not embedded as URLs.
    img: () => null,

    // Tables are part of GFM; simple styling to keep them legible.
    table: ({ children }) => (
      <div style={{ overflowX: 'auto', margin: '6px 0' }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 12.5 }}>{children}</table>
      </div>
    ),
    th: ({ children }) => (
      <th style={{ border: '1px solid var(--border)', padding: '4px 8px', textAlign: 'left', background: 'var(--surface-3)' }}>{children}</th>
    ),
    td: ({ children }) => (
      <td style={{ border: '1px solid var(--border)', padding: '4px 8px' }}>{children}</td>
    ),
  }
}

// ── Main export ──────────────────────────────────────────────────────────────

/**
 * RichText — renders a chat message body as Markdown.
 *
 * - GitHub-Flavored Markdown via remark-gfm (autolinks, strikethrough,
 *   tables, task lists).
 * - Syntax highlighting of fenced code blocks via rehype-highlight +
 *   highlight.js (theme imported once at app root).
 * - YouTube URLs get a thumbnail preview card below the message.
 * - The first non-YouTube URL gets an OG preview card fetched from
 *   /api/link-preview (title, description, image).
 * - External links go through a "Leaving AXON" confirmation modal so
 *   a malicious link text can't disguise its destination.
 * - react-markdown renders only React elements (no raw HTML), and we
 *   drop <img> overrides to null — no untrusted markup is injected.
 *
 * Memoized by content/className/style: MessageBubble is already memo'd,
 * but ReactMarkdown re-parses its input on every render of the parent
 * when upstream state changes (reactions, scroll, sibling updates).
 * Holding the same children means react-markdown keeps its AST —
 * measured ~8ms savings per message on a long-scroll in a 200-message
 * chat with mixed code blocks.
 */
function RichTextInner({ content, className, style, tail }) {
  const [pendingUrl, setPendingUrl] = useState(null)

  const firstUrlInContent = useMemo(() => firstUrl(content || ''), [content])
  const ytId              = firstUrlInContent ? extractYouTubeId(firstUrlInContent) : null
  // Don't show an OG card AND a YouTube card for the same URL. YouTube
  // has its own richer preview above.
  const ogUrl = firstUrlInContent && !ytId ? firstUrlInContent : null

  const handleLinkClick = (url) => {
    if (!url) return
    if (isInternal(url)) {
      window.open(url, '_blank', 'noopener,noreferrer')
    } else {
      setPendingUrl(url)
    }
  }

  const components = useMemo(() => makeComponents(handleLinkClick, tail), [tail])

  if (!content) return null

  return (
    <>
      <span
        className={className}
        style={{
          display: 'block',
          // Block children (code cards, tables) rely on this wrapper
          // to define their containing box. Without min-width:0 the
          // wrapper would size to its content inside any flex ancestor,
          // defeating the bubble's 62% cap for code messages.
          maxWidth: '100%',
          minWidth: 0,
          ...style,
        }}
      >
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[[rehypeHighlight, { ignoreMissing: true, detect: true }]]}
          components={components}
          // Disable raw HTML entirely (the default) — defence in depth.
          skipHtml
        >
          {content}
        </ReactMarkdown>
      </span>

      {ytId && (
        <YouTubePreview videoId={ytId} url={firstUrlInContent} onOpen={setPendingUrl} />
      )}

      {ogUrl && (
        // key={ogUrl} so switching messages remounts the card — keeps
        // state-reset logic out of the card's own useEffect.
        <LinkPreviewCard key={ogUrl} url={ogUrl} onOpen={handleLinkClick} />
      )}

      {pendingUrl && (
        <ExternalLinkModal url={pendingUrl} onClose={() => setPendingUrl(null)} />
      )}
    </>
  )
}

// Style is usually a new object literal per render ({}-equality fails),
// so the custom comparator falls back to JSON.stringify. This is cheap
// for the small style objects we pass (2-3 keys) and avoids needless
// re-parse of markdown content.
function samePropsShallowStyle(a, b) {
  if (a.content !== b.content) return false
  if (a.className !== b.className) return false
  // Reference-equal tail OR both falsy. Caller (MessageBubble) wraps the
  // tail in useMemo with stable deps so a re-render that doesn't actually
  // change the timestamp content keeps the same JSX reference.
  if ((a.tail || null) !== (b.tail || null)) return false
  const aS = a.style || null
  const bS = b.style || null
  if (aS === bS) return true
  if (!aS || !bS) return false
  return JSON.stringify(aS) === JSON.stringify(bS)
}

export default memo(RichTextInner, samePropsShallowStyle)
