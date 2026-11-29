import { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

// Inline emoji catalog. Carrying ~600 entries inline costs ~6 KB of source
// and lets the picker paint instantly on first open — way cheaper than
// pulling in @emoji-mart (50 KB+ of metadata) for what amounts to a flat
// list of glyphs. Categories are tuned for breadth without bloat.
const CATEGORIES = [
  {
    key: 'smileys', icon: '😀', label: 'Smileys',
    emojis: ['😀','😃','😄','😁','😆','😅','🤣','😂','🙂','🙃','😉','😊','😇','🥰','😍','🤩','😘','😗','☺️','😚','😙','🥲','😋','😛','😜','🤪','😝','🤑','🤗','🤭','🤫','🤔','🤐','🤨','😐','😑','😶','😏','😒','🙄','😬','🤥','😌','😔','😪','🤤','😴','😷','🤒','🤕','🤢','🤮','🤧','🥵','🥶','🥴','😵','🤯','🤠','🥳','😎','🤓','🧐','😕','😟','🙁','☹️','😮','😯','😲','😳','🥺','😦','😧','😨','😰','😥','😢','😭','😱','😖','😣','😞','😓','😩','😫','🥱','😤','😡','😠','🤬','😈','👿','💀','☠️','💩','🤡','👹','👺','👻','👽','👾','🤖'],
  },
  {
    key: 'gestures', icon: '👍', label: 'Gestures',
    emojis: ['👍','👎','👌','🤌','🤏','✌️','🤞','🫰','🤟','🤘','🤙','👈','👉','👆','🖕','👇','☝️','👋','🤚','🖐️','✋','🖖','👏','🙌','🫶','🤲','🙏','🤝','✍️','💅','🤳','💪','🦾','🦵','🦿','🦶','👂','🦻','👃','🧠','🫀','🫁','🦷','🦴','👀','👁️','👅','👄'],
  },
  {
    key: 'hearts', icon: '❤️', label: 'Hearts',
    emojis: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❣️','💕','💞','💓','💗','💖','💘','💝','💟','♥️','💌','💋','💯','💢','💥','💫','💦','💨','💣','💬','💭','💤'],
  },
  {
    key: 'animals', icon: '🐶', label: 'Animals',
    emojis: ['🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐸','🐵','🙈','🙉','🙊','🐒','🐔','🐧','🐦','🐤','🐣','🐥','🦆','🦅','🦉','🦇','🐺','🐗','🐴','🦄','🐝','🐛','🦋','🐌','🐞','🐜','🕷️','🦂','🐢','🐍','🦎','🦖','🦕','🐙','🦑','🦐','🦞','🦀','🐡','🐠','🐟','🐬','🐳','🐋','🦈','🐊','🐅','🐆','🦓','🦍','🦧','🐘','🦛','🦏','🐪','🐫','🦒','🦘','🐃','🐂','🐄','🐎','🐖','🐏','🐑','🦙','🐐','🦌','🐕','🐩','🐈','🐓','🦃','🦚','🦜','🦢','🦩','🕊️','🐇','🦝','🦡','🦔','🌸','💐','🌷','🌹','🌺','🌻','🌼','🌱','🌲','🌳','🌴','🌵','🌾','🌿','☘️','🍀','🍁','🍂','🍃'],
  },
  {
    key: 'food', icon: '🍔', label: 'Food',
    emojis: ['🍏','🍎','🍐','🍊','🍋','🍌','🍉','🍇','🍓','🫐','🍈','🍒','🍑','🥭','🍍','🥥','🥝','🍅','🍆','🥑','🥦','🥒','🌶️','🌽','🥕','🧄','🧅','🥔','🍠','🥐','🥯','🍞','🥖','🥨','🧀','🥚','🍳','🥞','🧇','🥓','🥩','🍗','🍖','🌭','🍔','🍟','🍕','🥪','🥙','🌮','🌯','🥗','🍝','🍜','🍲','🍛','🍣','🍱','🥟','🍤','🍙','🍚','🍘','🍥','🍢','🍡','🍧','🍨','🍦','🥧','🧁','🍰','🎂','🍮','🍭','🍬','🍫','🍿','🍩','🍪','🌰','🥜','🍯','🥛','🍼','☕','🍵','🥤','🍶','🍺','🍻','🥂','🍷','🥃','🍸','🍹','🍾','🧊'],
  },
  {
    key: 'activities', icon: '⚽', label: 'Activities',
    emojis: ['⚽','🏀','🏈','⚾','🎾','🏐','🏉','🎱','🏓','🏸','🏒','🏑','🥍','🏏','🥅','⛳','🏹','🎣','🤿','🥊','🥋','🎽','🛹','🛷','⛸️','🎿','⛷️','🏂','🏆','🥇','🥈','🥉','🏅','🎫','🎪','🎭','🎨','🎬','🎤','🎧','🎼','🎹','🥁','🎷','🎺','🎸','🎻','🎲','♟️','🎯','🎳','🎮','🎰','🧩'],
  },
  {
    key: 'travel', icon: '🚗', label: 'Travel',
    emojis: ['🚗','🚕','🚙','🚌','🚎','🏎️','🚓','🚑','🚒','🚐','🚚','🚛','🚜','🛵','🏍️','🚲','🛴','🚏','⛽','🚨','🚥','🚦','🛑','🚧','⚓','⛵','🚤','🛳️','⛴️','🚢','✈️','🛫','🛬','💺','🚁','🚀','🛸','🌍','🌎','🌏','🗺️','🏔️','⛰️','🌋','🗻','🏕️','🏖️','🏜️','🏝️','🏞️','🏟️','🏛️','🏗️','🏠','🏡','🏢','🏣','🏤','🏥','🏦','🏨','🏩','🏪','🏫','🏬','🏭','🏯','🏰','💒','🗼','🗽','⛪','🕌','🕍','⛩️','🕋','⛲','⛺','🌁','🌃','🏙️','🌄','🌅','🌆','🌇','🌉','🎠','🎡','🎢'],
  },
  {
    key: 'objects', icon: '💡', label: 'Objects',
    emojis: ['⌚','📱','💻','⌨️','🖥️','🖨️','🖱️','🕹️','💽','💾','💿','📀','📼','📷','📸','📹','🎥','📞','☎️','📟','📠','📺','📻','🎙️','🎚️','🎛️','🧭','⏱️','⏰','⏳','📡','🔋','🪫','🔌','💡','🔦','🕯️','🛢️','💸','💵','💰','💳','💎','⚖️','🧰','🔧','🔨','⚒️','🛠️','⛏️','🔩','⚙️','🔗','⛓️','🧲','💣','🧨','🪓','🔪','🛡️','⚰️','⚱️','🏺','🔮','📿','🧿','💈','⚗️','🔭','🔬','💊','💉','🌡️','🧴','🧷','🧹','🧺','🧻','🪣','🧼','🧽','🛒','📦','📫','📪','📬','📭','📮','📯','📜','📃','📄','📑','📊','📈','📉','🗒️','🗓️','📆','📅','📇','📋','📁','📂','🗂️','🗞️','📰','📓','📔','📒','📕','📗','📘','📙','📚','📖','🔖','📎','📐','📏','📌','📍','✂️','🖊️','🖋️','✒️','🖌️','🖍️','📝','✏️','🔍','🔎','🔒','🔓'],
  },
  {
    key: 'symbols', icon: '✅', label: 'Symbols',
    emojis: ['✅','❌','❎','✔️','➕','➖','➗','✖️','♾️','‼️','⁉️','❓','❔','❕','❗','〰️','💱','💲','⚕️','♻️','⚜️','🔱','📛','🔰','⭕','✳️','✴️','❇️','©️','®️','™️','#️⃣','*️⃣','0️⃣','1️⃣','2️⃣','3️⃣','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣','9️⃣','🔟','🔠','🔡','🔢','🔣','🔤','🅰️','🆎','🅱️','🆑','🆒','🆓','ℹ️','🆔','Ⓜ️','🆕','🆖','🅾️','🆗','🅿️','🆘','🆙','🆚','🔴','🟠','🟡','🟢','🔵','🟣','⚫','⚪','🟤','🟥','🟧','🟨','🟩','🟦','🟪','⬛','⬜','🟫','🔶','🔷','🔸','🔹','🔺','🔻','◼️','◻️','▪️','▫️'],
  },
]

// Floating emoji picker. Positions itself absolutely over its containing
// `position: relative` ancestor — usually the composer row — and surfaces
// just above it. Anchor flips the alignment edge so the picker can sit
// flush with whichever side of the composer the toggle button lives on.
//
// Keeps text-input selection intact: the buttons only fire on click,
// while pointerdown is preventDefaulted so the textarea never blurs and
// `selectionStart` stays valid for the parent's `insertText` call.
export default function EmojiPicker({ open, onClose, onSelect, anchor = 'right' }) {
  const [activeKey, setActiveKey] = useState(CATEGORIES[0].key)
  const containerRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onKey  = (e) => { if (e.key === 'Escape') onClose() }
    const onDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) onClose()
    }
    document.addEventListener('keydown', onKey)
    // pointerdown (not click) so we close BEFORE any click on a same-tap
    // target reroutes focus or fires its own logic. The toggle button
    // stops its own pointerdown from bubbling, so this listener never
    // fights the open/close handshake.
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open, onClose])

  const list = CATEGORIES.find(c => c.key === activeKey)?.emojis || []

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={containerRef}
          initial={{ opacity: 0, y: 8, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ duration: 0.16 }}
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            ...(anchor === 'right' ? { right: 0 } : { left: 0 }),
            bottom: 'calc(100% + 8px)',
            width: 320,
            maxWidth: 'calc(100vw - 16px)',
            height: 340,
            background: 'var(--surface-2)',
            border: '1px solid var(--border-md)',
            borderRadius: 14,
            boxShadow: '0 12px 48px rgba(0,0,0,0.55)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            zIndex: 60,
          }}
        >
          <div
            className="flex shrink-0"
            style={{
              padding: '6px 4px',
              gap: 2,
              borderBottom: '1px solid var(--border-md)',
            }}
          >
            {CATEGORIES.map(cat => (
              <button
                key={cat.key}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setActiveKey(cat.key)}
                title={cat.label}
                aria-label={cat.label}
                className="flex-1 flex items-center justify-center"
                style={{
                  height: 32,
                  borderRadius: 8,
                  background: activeKey === cat.key ? 'var(--surface-3)' : 'transparent',
                  fontSize: 18,
                  border: 'none',
                  cursor: 'pointer',
                  opacity: activeKey === cat.key ? 1 : 0.55,
                  lineHeight: 1,
                  transition: 'background 120ms ease, opacity 120ms ease',
                }}
              >
                {cat.icon}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto" style={{ padding: 6 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(8, 1fr)',
                gap: 2,
              }}
            >
              {list.map((emoji, i) => (
                <button
                  key={`${activeKey}-${i}`}
                  type="button"
                  // preventDefault on mousedown keeps textarea focus + selection
                  // alive across the click — without this, the input blurs and
                  // selectionStart/End collapse to the end on Chrome.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onSelect(emoji)}
                  style={{
                    height: 36,
                    fontSize: 22,
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    borderRadius: 6,
                    lineHeight: 1,
                    transition: 'background 100ms ease',
                  }}
                  onMouseEnter={(ev) => { ev.currentTarget.style.background = 'var(--surface-3)' }}
                  onMouseLeave={(ev) => { ev.currentTarget.style.background = 'transparent' }}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
