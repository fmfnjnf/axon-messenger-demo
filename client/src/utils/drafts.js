// Per-chat message drafts — a tiny external store with debounced
// localStorage persistence. Shape on disk: { [chatId]: text }.
//
// Design:
//   - The in-memory map is the source of truth during a session, so reads
//     (sidebar, MessageInput) are O(1) and always fresh.
//   - Writes go through setDraft(); listeners are notified synchronously
//     via useSyncExternalStore, localStorage is flushed on a 300 ms debounce
//     to avoid thrashing the disk while the user is typing.
//   - clearDraft() flushes immediately (deleting a draft is rare; latency
//     matters more than batching).

import { useSyncExternalStore } from 'react'

const LS_KEY     = 'max.drafts.v1'
const PERSIST_MS = 300

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const out = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.length > 0) out[String(k)] = v
    }
    return out
  } catch {
    return {}
  }
}

let drafts    = loadFromStorage()
let listeners = new Set()
let persistTimer = null

function notify() {
  // Replace the reference so useSyncExternalStore's shallow check fires.
  drafts = { ...drafts }
  for (const l of listeners) {
    try { l() } catch { /* ignore */ }
  }
}

function schedulePersist() {
  clearTimeout(persistTimer)
  persistTimer = setTimeout(persistNow, PERSIST_MS)
}

function persistNow() {
  clearTimeout(persistTimer)
  persistTimer = null
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(drafts))
  } catch { /* quota / disabled — ignore, the in-memory copy still works */ }
}

// ─── Public API ─────────────────────────────────────────────────────────────

export function getDraft(chatId) {
  if (chatId == null) return ''
  return drafts[String(chatId)] || ''
}

export function setDraft(chatId, text) {
  if (chatId == null) return
  const key = String(chatId)
  const next = text ?? ''
  if (!next.trim()) return clearDraft(key)
  if (drafts[key] === next) return
  drafts[key] = next
  notify()
  schedulePersist()
}

export function clearDraft(chatId) {
  if (chatId == null) return
  const key = String(chatId)
  if (!(key in drafts)) return
  delete drafts[key]
  notify()
  // Deletion happens in reaction to the user explicitly sending or wiping
  // the field — cut the debounce so the draft can't reappear after a reload.
  persistNow()
}

// Hook: returns the draft text for a single chat, re-renders when it
// changes. Scoped by chatId so unrelated draft edits don't ripple through
// every ChatItem in the sidebar.
export function useDraft(chatId) {
  const subscribe = (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const getSnapshot = () => drafts[String(chatId ?? '')] || ''
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

// Drop everything (e.g. on logout). Currently unused by the app, exported
// so future work can clean up without reaching into internals.
export function clearAllDrafts() {
  drafts = {}
  notify()
  persistNow()
}
