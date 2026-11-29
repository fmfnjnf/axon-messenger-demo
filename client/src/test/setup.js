// Vitest setup file — runs once before each test file.
// Imports @testing-library/jest-dom to extend Vitest's `expect` with DOM
// matchers (e.g. toBeInTheDocument, toHaveClass, toBeVisible). With this
// in place, component tests can read like product specs:
//   expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
import '@testing-library/jest-dom/vitest'
