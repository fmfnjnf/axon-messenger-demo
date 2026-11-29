import { slugifyForInvite, privacyToIsPrivate } from '../groupChat'

describe('slugifyForInvite', () => {
  it('lowercases ASCII words and joins them with single dashes', () => {
    expect(slugifyForInvite('Aurora Launch Crew')).toBe('aurora-launch-crew')
  })
})

describe('privacyToIsPrivate', () => {
  it('returns false for public', () => {
    expect(privacyToIsPrivate('public')).toBe(false)
  })

  it('returns true for private', () => {
    expect(privacyToIsPrivate('private')).toBe(true)
  })

  it('returns true for secret (backend has no E2E flag — secret maps to private)', () => {
    expect(privacyToIsPrivate('secret')).toBe(true)
  })

  it('defaults to true (private) for unknown values', () => {
    // safer default: any unrecognized privacy string should not accidentally
    // open the chat to the public — fail closed.
    expect(privacyToIsPrivate('whatever')).toBe(true)
    expect(privacyToIsPrivate('')).toBe(true)
    expect(privacyToIsPrivate(undefined)).toBe(true)
  })
})
