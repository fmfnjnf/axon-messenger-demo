// One-shot flag the in-app back buttons (Chats, ChannelView) raise right
// before calling navigate(-1). The popstate listener in Chats.jsx consumes
// it to tell our own user-tap-back apart from a system PWA edge-swipe.
//
// Why this exists: navigate(-1) and the system back gesture both trigger
// popstate, so the listener can't distinguish them on its own. Without
// this flag, the listener would either skip the slide for in-app taps
// (losing polish) or play the slide on system swipes (causing a second,
// duplicate slide on top of the OS-native gesture animation — the
// "double swipe" the user reported).
//
// The flag lives at module scope rather than in a context because the
// two back buttons are in sibling components; sharing through context
// would mean threading a provider down for a one-bit signal.

let pending = false

export function markInAppBack() {
  pending = true
}

// Returns true exactly once after markInAppBack(); subsequent reads are
// false until markInAppBack() is called again. Self-clearing keeps the
// listener from leaking the flag into an unrelated future popstate.
export function consumeInAppBack() {
  if (!pending) return false
  pending = false
  return true
}
