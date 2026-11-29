// Global, singleton state for whatever audio/video note is currently
// playing — be it a voice message bubble or a video-note PiP. The
// context holds a lightweight control-ref so <MediaHeader /> can toggle
// play/pause, change speed and close, without knowing which underlying
// <audio> or <video> element is actually running.
//
// Shape:
//   current = {
//     id,          // message id — used to locate the entry in the playlist
//     kind,        // 'voice' | 'video'
//     url,
//     senderName,
//     chatId,      // which chat the current media belongs to (for autoplay chain)
//     duration,    // seconds — may be null until metadata loads
//     rate,        // 1 | 1.5 | 2
//     isPlaying,   // synced from the underlying element's play/pause events
//     progress,    // 0..1
//   }
//
// Who does what:
//   • VoicePlayer / VideoNotePlayer call `setCurrent(info)` to announce
//     that a media should start — they don't create the <audio>/<video>.
//   • The global <FloatingPlayer /> (for video) and <GlobalAudioPlayer />
//     (for voice) watch `current`, create the underlying element, and
//     register its controls via `setControls(...)`.
//   • <MediaHeader /> and the bubbles read `current` and drive playback
//     through `requestToggle / requestRate / requestSeek / requestClose`.
//   • Chats.jsx feeds the per-chat playlist via `setPlaylist(chatId,
//     mediaEntries)` so `signalEnded()` can find the next media and chain.

import { createContext, useContext, useState, useCallback, useRef } from 'react'

const MediaPlayerContext = createContext({
  current: null,
  setCurrent:    () => {},
  setControls:   () => {},
  clearCurrent:  () => {},
  updateState:   () => {},
  setPlaylist:   () => {},
  signalEnded:   () => {},
  requestToggle: () => {},
  requestRate:   () => {},
  requestSeek:   () => {},
  requestClose:  () => {},
  // Slot registration for the physical <video> relocation trick: a
  // VideoNotePlayer bubble exposes its in-bubble target, and the global
  // video manager (FloatingPlayer) moves the one <video> into it
  // whenever that bubble is the active media and visible in the chat.
  registerBubbleSlot:   () => {},
  unregisterBubbleSlot: () => {},
  bubbleSlotsRef:       { current: new Map() },
  slotVersion:          0,
})

export function MediaPlayerProvider({ children }) {
  const [current, setCurrentState] = useState(null)
  const controlsRef   = useRef(null)          // latest controls for the active player
  const playlistsRef  = useRef({})            // { [chatId]: MediaEntry[] }
  const bubbleSlotsRef = useRef(new Map())    // url → HTMLElement (in-bubble target)
  // Monotonic counter — incremented whenever a bubble slot registers /
  // unregisters. FloatingPlayer watches this via effect deps to re-run
  // its placement logic without paying for a full consumer re-render.
  const [slotVersion, setSlotVersion] = useState(0)

  const registerBubbleSlot = useCallback((url, el) => {
    if (!url || !el) return
    bubbleSlotsRef.current.set(String(url), el)
    setSlotVersion(v => v + 1)
  }, [])

  const unregisterBubbleSlot = useCallback((url, el) => {
    if (!url) return
    const key = String(url)
    if (bubbleSlotsRef.current.get(key) === el) {
      bubbleSlotsRef.current.delete(key)
      setSlotVersion(v => v + 1)
    }
  }, [])

  const setCurrent = useCallback((info) => {
    if (!info || !info.url) return
    // Stop whatever was playing before we swap in the new media. Without
    // this a chat switch followed by tapping a different voice would leave
    // two <audio> elements playing simultaneously — the old one in closure
    // from the unmounted bubble, and the new one.
    const prev = controlsRef.current
    if (prev && prev !== info.controls) {
      try { prev.pause?.() } catch { /* ignore */ }
    }
    // If the caller supplied controls, lock them in; otherwise clear —
    // the owning player (GlobalAudioPlayer / FloatingPlayer) will install
    // fresh ones via setControls() once it mounts an element.
    controlsRef.current = info.controls || null
    setCurrentState({
      id:          info.id ?? info.url,
      kind:        info.kind || 'voice',
      url:         info.url,
      senderName:  info.senderName || '',
      // Display title shown in MediaHeader — the name of the chat or channel
      // where this media lives. Avoids the 'Unknown' fallback for forwarded
      // posts and system messages (user_id = NULL) where no sender exists.
      chatTitle:   info.chatTitle || '',
      chatId:      info.chatId != null ? String(info.chatId) : null,
      // Route where inline playback lives. FloatingPlayer picks the inline
      // bubble slot when location.pathname === contextPath; else it hoists
      // the <video> into the floating PiP. Channel routes (/chats/channel/
      // <id>) don't match the DM convention so we let callers override.
      contextPath: info.contextPath || (info.chatId != null ? `/chats/${info.chatId}` : null),
      duration:    info.duration ?? null,
      rate:        info.rate ?? 1,
      isPlaying:   true,
      progress:    0,
    })
  }, [])

  const setControls = useCallback((controls) => {
    controlsRef.current = controls || null
  }, [])

  const clearCurrent = useCallback(() => {
    controlsRef.current = null
    setCurrentState(null)
  }, [])

  const updateState = useCallback((patch) => {
    if (!patch) return
    setCurrentState(prev => (prev ? { ...prev, ...patch } : prev))
  }, [])

  const setPlaylist = useCallback((chatId, list) => {
    if (chatId == null) return
    playlistsRef.current = {
      ...playlistsRef.current,
      [String(chatId)]: Array.isArray(list) ? list : [],
    }
  }, [])

  // Called by a player when its element emits `ended`. Walks the playlist
  // for the current media's chat to find the next voice/video entry. If
  // one is found the context swaps `current` to it and lets the owning
  // player (FloatingPlayer for video, GlobalAudioPlayer for voice) pick
  // up and start playback. If nothing is next, the state is cleared and
  // the sticky header animates away.
  const signalEnded = useCallback(() => {
    setCurrentState(prev => {
      if (!prev) return prev
      const list = playlistsRef.current[prev.chatId] || []
      const idx  = list.findIndex(e => String(e.id) === String(prev.id))
      const next = idx >= 0 ? list[idx + 1] : null
      if (next) {
        // Pause the old controls but keep chain state.
        try { controlsRef.current?.pause?.() } catch { /* ignore */ }
        controlsRef.current = null
        return {
          id:          next.id,
          kind:        next.kind,
          url:         next.url,
          senderName:  next.senderName || '',
          // Chained next item belongs to the same chat, so carry the label.
          chatTitle:   prev.chatTitle,
          chatId:      prev.chatId,
          // Carry the origin route so channel chains keep playing inline
          // when we stay on the channel page.
          contextPath: prev.contextPath,
          duration:    next.duration ?? null,
          rate:        prev.rate,          // preserve user's chosen speed
          isPlaying:   true,
          progress:    0,
        }
      }
      // End of the line — stop & clear.
      try { controlsRef.current?.pause?.() } catch { /* ignore */ }
      controlsRef.current = null
      return null
    })
  }, [])

  const requestToggle = useCallback(() => {
    const c = controlsRef.current
    if (!c) return
    setCurrentState(prev => {
      if (!prev) return prev
      if (prev.isPlaying) { try { c.pause?.() } catch { /* ignore */ } }
      else                { try { c.play?.()  } catch { /* ignore */ } }
      return prev // actual isPlaying flip is driven by the element's play/pause event
    })
  }, [])

  const requestRate = useCallback((r) => {
    const c = controlsRef.current
    try { c?.setRate?.(r) } catch { /* ignore */ }
    setCurrentState(prev => (prev ? { ...prev, rate: r } : prev))
  }, [])

  const requestSeek = useCallback((ratio) => {
    const c = controlsRef.current
    try { c?.seek?.(ratio) } catch { /* ignore */ }
    setCurrentState(prev => (prev ? { ...prev, progress: Math.max(0, Math.min(1, ratio)) } : prev))
  }, [])

  const requestClose = useCallback(() => {
    const c = controlsRef.current
    try { c?.pause?.() } catch { /* ignore */ }
    controlsRef.current = null
    setCurrentState(null)
  }, [])

  return (
    <MediaPlayerContext.Provider value={{
      current,
      setCurrent, setControls, clearCurrent, updateState,
      setPlaylist, signalEnded,
      requestToggle, requestRate, requestSeek, requestClose,
      registerBubbleSlot, unregisterBubbleSlot, bubbleSlotsRef, slotVersion,
    }}>
      {children}
    </MediaPlayerContext.Provider>
  )
}

export function useMediaPlayer() {
  return useContext(MediaPlayerContext)
}
