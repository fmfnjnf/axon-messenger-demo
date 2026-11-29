import { useEffect, useRef, useState } from 'react'

// Ambient neural-network background for the AXON hero. Drifting nodes
// connected by thin lines, with occasional bright pulses travelling
// along an edge to suggest data transit / a neural impulse.
//
// Design constraints (from the spec):
//   • Subtle — sits behind the heading + buttons, must not distract.
//   • Density scales with viewport area (capped) so a phone shows
//     ~25 nodes, an FHD desktop shows ~80.
//   • Only paused for prefers-reduced-motion. Otherwise runs everywhere
//     (kept cheap enough for mobile by capping node count + DPR).
//   • Self-contained: own canvas, own RAF, own listeners — cleans up
//     when the parent unmounts (route change away from /about).
//
// The component fills its parent (the hero section) via `position:
// absolute; inset: 0`. The parent must be a positioned element.
export default function NeuralBackground() {
  const canvasRef = useRef(null)
  const [enabled, setEnabled] = useState(true)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    setEnabled(!reducedMotion.matches)
  }, [])

  useEffect(() => {
    if (!enabled) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    // ── Tuning knobs ─────────────────────────────────────────────────
    // Density: one node per ~18k px² of hero area, clamped to a sane
    // range. The constants below were tuned to read as "constellation"
    // not "static" on FHD without exploding mobile node counts.
    const NODE_AREA_DIVISOR    = 18000
    const NODE_MIN             = 25
    const NODE_MAX             = 80
    const CONNECT_DIST         = 140
    const CONNECT_DIST_SQ      = CONNECT_DIST * CONNECT_DIST
    const DRIFT_SPEED          = 0.15  // px / 60fps frame, both axes
    const PULSE_SPAWN_P        = 0.022 // per-frame probability when below cap
    const MAX_PULSES           = 5
    const PULSE_LIFE_MIN       = 700   // ms
    const PULSE_LIFE_VAR       = 500   // ms (added on top of min)

    // Cursor interaction (desktop only — touch devices don't hover):
    // the cursor acts as a virtual node, drawing brighter connections
    // to nearby real nodes and occasionally firing a pulse outward.
    const CURSOR_CONNECT_DIST    = 190
    const CURSOR_CONNECT_DIST_SQ = CURSOR_CONNECT_DIST * CURSOR_CONNECT_DIST
    const CURSOR_PULSE_P         = 0.04 // per-frame probability when cursor over hero

    const nodes  = []
    const pulses = []
    let width  = 0
    let height = 0
    const cursor = { x: -9999, y: -9999, has: false }

    function makeNode() {
      return {
        x:  Math.random() * width,
        y:  Math.random() * height,
        vx: (Math.random() - 0.5) * DRIFT_SPEED,
        vy: (Math.random() - 0.5) * DRIFT_SPEED,
        r:  0.9 + Math.random() * 0.7,
      }
    }

    function resize() {
      const parent = canvas.parentElement
      width  = parent ? parent.clientWidth  : window.innerWidth
      height = parent ? parent.clientHeight : window.innerHeight
      canvas.width  = Math.round(width  * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width  = width  + 'px'
      canvas.style.height = height + 'px'
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const target = Math.round((width * height) / NODE_AREA_DIVISOR)
      const count  = Math.max(NODE_MIN, Math.min(NODE_MAX, target))
      // Grow / shrink in place so existing nodes keep their drift state
      // across resizes (window resize doesn't visibly "reset" the field).
      while (nodes.length > count) nodes.pop()
      while (nodes.length < count) nodes.push(makeNode())
    }

    resize()
    window.addEventListener('resize', resize)

    // ResizeObserver picks up parent-size changes that don't fire a
    // window resize (e.g. the hero re-flowing as web fonts settle, or
    // sidebar toggles in some future layout).
    let ro
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      ro = new ResizeObserver(resize)
      ro.observe(canvas.parentElement)
    }

    // Cursor tracking — only attach on devices that actually have a
    // hovering mouse pointer. Touch devices skip this entirely; the
    // base constellation still runs for them.
    const desktopHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches
    const onMove = (e) => {
      const rect = canvas.getBoundingClientRect()
      cursor.x = e.clientX - rect.left
      cursor.y = e.clientY - rect.top
      cursor.has = true
    }
    const onLeave = () => { cursor.has = false }
    if (desktopHover && canvas.parentElement) {
      canvas.parentElement.addEventListener('mousemove',  onMove)
      canvas.parentElement.addEventListener('mouseleave', onLeave)
    }

    let raf     = 0
    let lastT   = performance.now()
    let visible = true

    // Pause the rAF when the hero is scrolled out of view. Without this,
    // the canvas keeps doing O(n²) distance checks + draws + shadow blur
    // per frame even when the user is reading the features section
    // halfway down the page. On mobile that wasted CPU steals frames
    // from the scroller and reads as scroll stutter / momentum dying.
    // 100px buffer so the loop has resumed by the time the hero re-enters.
    const io = (typeof IntersectionObserver !== 'undefined' && canvas.parentElement)
      ? new IntersectionObserver(
          ([entry]) => {
            const nowVisible = entry.isIntersecting
            if (nowVisible && !visible) {
              visible = true
              lastT   = performance.now()
              raf     = requestAnimationFrame(loop)
            } else if (!nowVisible && visible) {
              visible = false
              cancelAnimationFrame(raf)
              raf = 0
            }
          },
          { rootMargin: '100px' }
        )
      : null
    if (io) io.observe(canvas.parentElement)

    function loop(t) {
      const dt   = Math.min(50, t - lastT)
      const step = dt / 16  // normalize to "60fps frames" so velocity tuning is FPS-independent
      lastT = t

      // ── Drift + edge bounce ────────────────────────────────────────
      for (const n of nodes) {
        n.x += n.vx * step
        n.y += n.vy * step
        if (n.x <= 0 || n.x >= width)  n.vx *= -1
        if (n.y <= 0 || n.y >= height) n.vy *= -1
        if (n.x < 0)       n.x = 0
        if (n.x > width)   n.x = width
        if (n.y < 0)       n.y = 0
        if (n.y > height)  n.y = height
      }

      // ── Spawn pulses ───────────────────────────────────────────────
      // Pick a random source node, find a neighbour within connect
      // distance, fire a pulse along that edge. Skipping the spawn if
      // the source has no neighbours keeps stray pulses on lone nodes
      // out of the picture.
      if (pulses.length < MAX_PULSES && Math.random() < PULSE_SPAWN_P) {
        const fromIdx = Math.floor(Math.random() * nodes.length)
        const from    = nodes[fromIdx]
        let bestIdx   = -1
        let bestDist  = Infinity
        // Pick the nearest neighbour among up to 6 random candidates
        // (avoids an O(n) scan per spawn while still preferring close
        // edges, which look more "connected" than long ones).
        for (let k = 0; k < 6; k++) {
          const j = Math.floor(Math.random() * nodes.length)
          if (j === fromIdx) continue
          const dx = nodes[j].x - from.x
          const dy = nodes[j].y - from.y
          const d  = dx * dx + dy * dy
          if (d < bestDist && d < CONNECT_DIST_SQ) { bestDist = d; bestIdx = j }
        }
        if (bestIdx !== -1) {
          pulses.push({
            fromIdx,
            toIdx: bestIdx,
            t:     0,
            life:  PULSE_LIFE_MIN + Math.random() * PULSE_LIFE_VAR,
          })
        }
      }

      // Cursor-originated pulse — fires periodically while the cursor
      // is over the hero, toward its nearest node within range. The
      // source position is snapshotted at spawn so the pulse doesn't
      // chase the cursor mid-flight (it should look like data leaving
      // the cursor, not following it).
      if (cursor.has && pulses.length < MAX_PULSES + 2 && Math.random() < CURSOR_PULSE_P) {
        let bestIdx  = -1
        let bestDist = Infinity
        for (let i = 0; i < nodes.length; i++) {
          const dx = nodes[i].x - cursor.x
          const dy = nodes[i].y - cursor.y
          const d  = dx * dx + dy * dy
          if (d < bestDist && d < CURSOR_CONNECT_DIST_SQ) { bestDist = d; bestIdx = i }
        }
        if (bestIdx !== -1) {
          pulses.push({
            fromX: cursor.x,
            fromY: cursor.y,
            toIdx: bestIdx,
            t:     0,
            life:  500 + Math.random() * 300,
          })
        }
      }

      // ── Render ─────────────────────────────────────────────────────
      ctx.clearRect(0, 0, width, height)

      // Connections — alpha falls off with distance. Single beginPath
      // per stroke style is faster than per-line, but we want per-line
      // alpha; instead we batch by computing alpha first and grouping
      // nothing — at n ≤ 80 the overhead is invisible.
      ctx.lineWidth = 0.6
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]
          const dx = a.x - b.x
          const dy = a.y - b.y
          const dSq = dx * dx + dy * dy
          if (dSq > CONNECT_DIST_SQ) continue
          const alpha = (1 - Math.sqrt(dSq) / CONNECT_DIST) * 0.22
          ctx.strokeStyle = `rgba(123, 150, 248, ${alpha})`
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
      }

      // Cursor connections — slightly brighter than node-to-node so the
      // interaction reads clearly without breaking the subtle aesthetic.
      // Drawn before nodes so the node dots paint on top of any line
      // that lands at their centre.
      if (cursor.has) {
        ctx.lineWidth = 0.8
        for (const n of nodes) {
          const dx = n.x - cursor.x
          const dy = n.y - cursor.y
          const dSq = dx * dx + dy * dy
          if (dSq > CURSOR_CONNECT_DIST_SQ) continue
          const alpha = (1 - Math.sqrt(dSq) / CURSOR_CONNECT_DIST) * 0.55
          ctx.strokeStyle = `rgba(180, 210, 255, ${alpha})`
          ctx.beginPath()
          ctx.moveTo(cursor.x, cursor.y)
          ctx.lineTo(n.x, n.y)
          ctx.stroke()
        }
      }

      // Nodes
      ctx.fillStyle = 'rgba(123, 150, 248, 0.55)'
      for (const n of nodes) {
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2)
        ctx.fill()
      }

      // Pulses — bright traveling dot with a soft halo. Bell-shaped
      // intensity (sin πt) means pulses fade in at the source and out
      // at the destination instead of popping on/off.
      //
      // Source can be either a live node reference (node-to-node
      // pulse, follows node drift) or a snapshotted point (cursor
      // pulse — should not chase the cursor mid-flight).
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i]
        p.t += dt
        if (p.t >= p.life) { pulses.splice(i, 1); continue }
        const from = (p.fromX !== undefined) ? { x: p.fromX, y: p.fromY } : nodes[p.fromIdx]
        const to   = nodes[p.toIdx]
        if (!from || !to) { pulses.splice(i, 1); continue }

        const progress  = p.t / p.life
        const x         = from.x + (to.x - from.x) * progress
        const y         = from.y + (to.y - from.y) * progress
        const intensity = Math.sin(progress * Math.PI)

        ctx.shadowColor = `rgba(150, 200, 255, ${intensity * 0.85})`
        ctx.shadowBlur  = 14
        ctx.fillStyle   = `rgba(200, 225, 255, ${intensity * 0.95})`
        ctx.beginPath()
        ctx.arc(x, y, 1.8 + intensity * 1.4, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0
      }

      if (visible) raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      if (ro) ro.disconnect()
      if (io) io.disconnect()
      if (desktopHover && canvas.parentElement) {
        canvas.parentElement.removeEventListener('mousemove',  onMove)
        canvas.parentElement.removeEventListener('mouseleave', onLeave)
      }
    }
  }, [enabled])

  if (!enabled) return null
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position:      'absolute',
        inset:         0,
        pointerEvents: 'none',
        zIndex:        1,
      }}
    />
  )
}
