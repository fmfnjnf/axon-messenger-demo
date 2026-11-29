import {
  slugFromName,
  validateChannelHandle,
  RESERVED_CHANNEL_HANDLES,
} from '../channelHandle'

// ── slugFromName ──────────────────────────────────────────────
// Auto-suggest a channel handle from the user-typed channel name.
// Lowercases, strips non-[a-z0-9_-\s], collapses whitespace AND dashes
// to single underscores, caps at 32. Mirrors the slugFromName helper
// inlined in claudedesign/create-channel.html.

describe('slugFromName', () => {
  it('lowercases ASCII words and joins them with underscores', () => {
    expect(slugFromName('My Channel')).toBe('my_channel')
  })

  it('collapses dashes into single underscores', () => {
    expect(slugFromName('hello-world')).toBe('hello_world')
  })

  it('trims leading and trailing whitespace', () => {
    expect(slugFromName('  spaced  ')).toBe('spaced')
  })

  it('collapses runs of whitespace and dashes', () => {
    expect(slugFromName('a   b---c')).toBe('a_b_c')
  })

  it('strips characters outside [a-z0-9_\\s-]', () => {
    expect(slugFromName('!!!alpha!!!')).toBe('alpha')
  })

  it('strips non-ASCII letters (Cyrillic etc.)', () => {
    // Channels require ASCII handles per backend; Cyrillic-only names
    // produce empty slugs so the UI shows the placeholder instead.
    expect(slugFromName('Привет мир')).toBe('')
  })

  it('returns empty for nullish input', () => {
    expect(slugFromName(undefined)).toBe('')
    expect(slugFromName(null)).toBe('')
    expect(slugFromName('')).toBe('')
  })

  it('caps the result at 32 characters', () => {
    const long = 'a'.repeat(50)
    expect(slugFromName(long)).toHaveLength(32)
  })

  it('keeps existing underscores intact', () => {
    expect(slugFromName('user_name')).toBe('user_name')
  })
})

// ── validateChannelHandle ─────────────────────────────────────
// Returns { valid, reason } so the caller can render specific hint
// text per failure mode. Reasons match the mockup's hint dispatch:
//   too_short  — fewer than 3 chars (>0, since empty has no hint)
//   too_long   — more than 32 chars
//   bad_format — contains chars outside [a-z0-9_]
//   not_a_letter — doesn't start with a letter
//   reserved   — matches RESERVED_CHANNEL_HANDLES
//   null reason + valid:false used for empty (caller renders default hint)

describe('validateChannelHandle', () => {
  it('accepts a minimal valid handle', () => {
    expect(validateChannelHandle('abc')).toEqual({ valid: true, reason: null })
  })

  it('accepts a typical handle with digits and underscores', () => {
    expect(validateChannelHandle('aurora_news_2026'))
      .toEqual({ valid: true, reason: null })
  })

  it('accepts a 32-char handle (boundary)', () => {
    const exactly32 = 'a' + 'b'.repeat(31)
    expect(validateChannelHandle(exactly32))
      .toEqual({ valid: true, reason: null })
  })

  it('returns reason=null for empty input (no hint yet)', () => {
    expect(validateChannelHandle('')).toEqual({ valid: false, reason: null })
  })

  it('flags handles shorter than 3 chars as too_short', () => {
    expect(validateChannelHandle('a'))
      .toEqual({ valid: false, reason: 'too_short' })
    expect(validateChannelHandle('ab'))
      .toEqual({ valid: false, reason: 'too_short' })
  })

  it('flags handles longer than 32 chars as too_long', () => {
    expect(validateChannelHandle('a'.repeat(33)))
      .toEqual({ valid: false, reason: 'too_long' })
  })

  it('flags handles starting with a non-letter', () => {
    expect(validateChannelHandle('1abc'))
      .toEqual({ valid: false, reason: 'not_a_letter' })
    expect(validateChannelHandle('_abc'))
      .toEqual({ valid: false, reason: 'not_a_letter' })
  })

  it('flags handles containing disallowed characters', () => {
    expect(validateChannelHandle('has-dash'))
      .toEqual({ valid: false, reason: 'bad_format' })
    expect(validateChannelHandle('has space'))
      .toEqual({ valid: false, reason: 'bad_format' })
    expect(validateChannelHandle('Capitals'))
      .toEqual({ valid: false, reason: 'bad_format' })
  })

  it('flags reserved handles', () => {
    expect(validateChannelHandle('axon'))
      .toEqual({ valid: false, reason: 'reserved' })
    expect(validateChannelHandle('admin'))
      .toEqual({ valid: false, reason: 'reserved' })
  })

  it('prioritizes format over length when both fail', () => {
    // Caller wants the most actionable hint first. "A-" is too short
    // AND has bad format; the format reason is more useful since fixing
    // the bad chars usually also lengthens the input.
    expect(validateChannelHandle('A-'))
      .toEqual({ valid: false, reason: 'bad_format' })
  })

  it('exposes RESERVED_CHANNEL_HANDLES as a Set for direct lookup', () => {
    expect(RESERVED_CHANNEL_HANDLES instanceof Set).toBe(true)
    expect(RESERVED_CHANNEL_HANDLES.has('axon')).toBe(true)
  })
})
