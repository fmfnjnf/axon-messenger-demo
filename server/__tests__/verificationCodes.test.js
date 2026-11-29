const {
  generateVerificationCode,
  evaluateCodeAttempt,
} = require('../utils/verificationCodes');

// generateVerificationCode — the shape the email pipeline depends on:
// six numeric digits, zero-padded, non-trivially random.
describe('generateVerificationCode', () => {
  it('returns a 6-character string of decimal digits', () => {
    for (let i = 0; i < 100; i++) {
      const code = generateVerificationCode();
      expect(typeof code).toBe('string');
      expect(code).toMatch(/^[0-9]{6}$/);
    }
  });

  it('zero-pads small numbers to six digits', () => {
    // Drive 1000 generations; any code with a leading zero (≈ 10% of
    // the space) proves padding works. We don't assert "at least one
    // had a leading zero" probabilistically — instead we assert that
    // every output is exactly length 6, which is what padding gives us.
    for (let i = 0; i < 1000; i++) {
      expect(generateVerificationCode()).toHaveLength(6);
    }
  });

  it('produces varied output across calls', () => {
    // 100 generations; any reasonable RNG yields >50 unique codes.
    // This catches a regression where the implementation accidentally
    // returns a constant (the only way < 50 unique codes occurs in 100
    // tries with a uniform 6-digit RNG is a collision pile-up beyond
    // astronomical odds, so the failure mode is bug-shaped, not flake-shaped).
    const seen = new Set();
    for (let i = 0; i < 100; i++) seen.add(generateVerificationCode());
    expect(seen.size).toBeGreaterThan(50);
  });
});

// evaluateCodeAttempt — pure verdict function given a DB-shaped record,
// a candidate string from the user, and "now". Controllers do the DB
// work (fetch row, increment attempts), then hand the post-increment
// record to this function for the actual ok/expired/wrong/exhausted
// decision. Order of precedence matters: an expired or already-used
// row must reject even if the code happens to match, and the
// too-many-attempts gate fires before code comparison so an attacker
// who burns 5 wrong tries can't sneak a lucky 6th past the lock.
describe('evaluateCodeAttempt', () => {
  const baseRecord = () => ({
    code: '123456',
    expires_at: new Date('2026-05-12T12:00:00Z'),
    used: false,
    attempts: 1,
  });
  const beforeExpiry = new Date('2026-05-12T11:00:00Z');
  const afterExpiry  = new Date('2026-05-12T13:00:00Z');

  it('returns ok when the code matches and the record is live', () => {
    const result = evaluateCodeAttempt({
      record: baseRecord(),
      candidate: '123456',
      now: beforeExpiry,
      maxAttempts: 5,
    });
    expect(result).toEqual({ ok: true, status: 'ok' });
  });

  it('returns no-record when the record is null or undefined', () => {
    expect(evaluateCodeAttempt({
      record: null,
      candidate: '123456',
      now: beforeExpiry,
      maxAttempts: 5,
    })).toEqual({ ok: false, status: 'no-record' });

    expect(evaluateCodeAttempt({
      record: undefined,
      candidate: '123456',
      now: beforeExpiry,
      maxAttempts: 5,
    })).toEqual({ ok: false, status: 'no-record' });
  });

  it('returns already-used when used=true (even with correct code)', () => {
    const record = { ...baseRecord(), used: true };
    const result = evaluateCodeAttempt({
      record,
      candidate: '123456',
      now: beforeExpiry,
      maxAttempts: 5,
    });
    expect(result).toEqual({ ok: false, status: 'already-used' });
  });

  it('returns expired when now > expires_at (even with correct code)', () => {
    const result = evaluateCodeAttempt({
      record: baseRecord(),
      candidate: '123456',
      now: afterExpiry,
      maxAttempts: 5,
    });
    expect(result).toEqual({ ok: false, status: 'expired' });
  });

  it('returns too-many-attempts when attempts > maxAttempts (even with correct code)', () => {
    // Lockout takes precedence over a correct guess — burning the cap
    // can't be retroactively redeemed by getting it right on the over-cap try.
    const record = { ...baseRecord(), attempts: 6 };
    const result = evaluateCodeAttempt({
      record,
      candidate: '123456',
      now: beforeExpiry,
      maxAttempts: 5,
    });
    expect(result).toEqual({ ok: false, status: 'too-many-attempts' });
  });

  it('returns wrong-code with remainingAttempts when code differs', () => {
    const record = { ...baseRecord(), attempts: 2 };
    const result = evaluateCodeAttempt({
      record,
      candidate: '999999',
      now: beforeExpiry,
      maxAttempts: 5,
    });
    expect(result).toEqual({ ok: false, status: 'wrong-code', remainingAttempts: 3 });
  });

  it('returns wrong-code with remainingAttempts=0 on the final wrong try', () => {
    // attempts === maxAttempts means this was the last allowed shot.
    // Wrong on this attempt = no more chances. The controller will mark
    // the row used=TRUE in response so future tries hit already-used.
    const record = { ...baseRecord(), attempts: 5 };
    const result = evaluateCodeAttempt({
      record,
      candidate: '999999',
      now: beforeExpiry,
      maxAttempts: 5,
    });
    expect(result).toEqual({ ok: false, status: 'wrong-code', remainingAttempts: 0 });
  });
});
