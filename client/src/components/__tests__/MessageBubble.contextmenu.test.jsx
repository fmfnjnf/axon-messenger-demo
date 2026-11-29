// Desktop right-click context menu for chat messages.
//
// Spec (desktop / fine-pointer only):
//   1. The old hover-action icon bar (.msg-hover-actions) is gone.
//   2. Right-clicking a message opens a flat action menu at the cursor.
//   3. That menu has NO full-viewport blur backdrop — unlike the mobile
//      long-press menu, the chat behind it stays sharp. Only a transparent
//      click-catcher sits behind the panel to dismiss on outside click.
//   4. The menu's actions respect ownership (own message → edit + delete
//      for everyone, no report; received message → report, no edit).
//   5. On a coarse-pointer (touch) device the right-click / synthesized
//      contextmenu does NOT open this menu — the long-press menu owns it.
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import i18n from '../../i18n'

// Inline literal in the factory — vitest hoists vi.mock above imports, so
// referencing an outer binding here would hit a TDZ error.
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-me' } }),
}))

import MessageBubble from '../MessageBubble'

const MY_ID = 'user-me'

// isFinePointer() inside MessageBubble reads matchMedia('(... pointer: fine)').
// jsdom has no matchMedia, so we install one we can flip per test.
let finePointer = true
beforeAll(async () => {
  await i18n.changeLanguage('en')
  window.matchMedia = (query) => ({
    matches: /pointer:\s*fine/.test(query) ? finePointer : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
})
beforeEach(() => { finePointer = true })
afterEach(() => { cleanup() })

const baseHandlers = () => ({
  onReact: vi.fn(),
  onDeleteMe: vi.fn(),
  onDeleteAll: vi.fn(),
  onReply: vi.fn(),
  onForward: vi.fn(),
  onReport: vi.fn(),
  onEdit: vi.fn(),
  onPin: vi.fn(),
  onUnpin: vi.fn(),
})

function makeMessage(overrides = {}) {
  return {
    id: 'm1',
    sender_id: 'someone-else',
    sender_name: 'Alice',
    sender_avatar: null,
    content: 'Hello world',
    created_at: '2026-05-21T10:00:00.000Z',
    reactions: [],
    ...overrides,
  }
}

function rightClick(container) {
  fireEvent.contextMenu(container.querySelector('.bubble-text'), { clientX: 60, clientY: 60 })
}

describe('MessageBubble desktop context menu', () => {
  test('no longer renders the desktop hover-action icon bar', () => {
    const { container } = render(<MessageBubble message={makeMessage()} {...baseHandlers()} />)
    expect(container.querySelector('.msg-hover-actions')).toBeNull()
  })

  test('right-click on a received message opens a flat action menu', () => {
    const { container } = render(<MessageBubble message={makeMessage()} {...baseHandlers()} />)
    // Nothing is open before the right-click.
    expect(screen.queryByText(i18n.t('message.forward'))).toBeNull()

    rightClick(container)

    expect(screen.getByText(i18n.t('message.reply'))).toBeInTheDocument()
    expect(screen.getByText(i18n.t('message.forward'))).toBeInTheDocument()
    expect(screen.getByText(i18n.t('message.copy'))).toBeInTheDocument()
    expect(screen.getByText(i18n.t('report.buttonTitle'))).toBeInTheDocument()
  })

  test('right-click menu has NO full-viewport blur backdrop', () => {
    const { container } = render(<MessageBubble message={makeMessage()} {...baseHandlers()} />)
    rightClick(container)

    const overlay = document.querySelector('[data-testid="msg-ctx-overlay"]')
    expect(overlay).not.toBeNull()
    expect(overlay.style.backdropFilter).toBe('')
    expect(overlay.style.webkitBackdropFilter || '').toBe('')
    expect(overlay.style.background).toBe('transparent')
  })

  test('clicking a menu action fires its handler', () => {
    const handlers = baseHandlers()
    const { container } = render(<MessageBubble message={makeMessage()} {...handlers} />)
    rightClick(container)

    fireEvent.click(screen.getByText(i18n.t('message.forward')))
    expect(handlers.onForward).toHaveBeenCalledTimes(1)
  })

  test('own message: shows edit + delete-for-everyone, hides report', () => {
    const { container } = render(<MessageBubble message={makeMessage({ sender_id: MY_ID })} {...baseHandlers()} />)
    rightClick(container)

    expect(screen.getByText(i18n.t('message.edit'))).toBeInTheDocument()
    expect(screen.getByText(i18n.t('message.delete_all'))).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('report.buttonTitle'))).toBeNull()
  })

  test('does not open on a coarse-pointer (touch) device', () => {
    finePointer = false
    const { container } = render(<MessageBubble message={makeMessage()} {...baseHandlers()} />)
    rightClick(container)
    expect(screen.queryByText(i18n.t('message.forward'))).toBeNull()
  })
})
