// Smoke test — verifies the test infrastructure itself works end-to-end:
// vitest discovers and runs the file, jsdom provides a DOM for RTL to render
// into, and the @testing-library/jest-dom matcher (toBeInTheDocument) is
// available globally. If this file fails, no other test in the project can
// be trusted — the harness is broken before any product code runs.
//
// React is imported explicitly even though the app code uses the automatic
// JSX runtime — Vitest's transform pipeline doesn't always pick up the
// plugin-react automatic-runtime config inside test files. Cheap to import,
// avoids fighting the build chain.
import React from 'react'
import { render, screen } from '@testing-library/react'

test('vitest discovers and runs tests in this project', () => {
  expect(1 + 1).toBe(2)
})

test('react testing library renders into jsdom and matchers work', () => {
  render(<button type="button">click me</button>)
  expect(screen.getByRole('button', { name: /click me/i })).toBeInTheDocument()
})
