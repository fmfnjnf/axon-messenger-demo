const { isBlacklisted, makeBlacklistFilter, BLACKLIST } = require('../utils/fileBlacklist');

describe('isBlacklisted', () => {
  it('flags known executable extensions', () => {
    expect(isBlacklisted('virus.exe')).toBe(true);
    expect(isBlacklisted('installer.msi')).toBe(true);
    expect(isBlacklisted('script.bat')).toBe(true);
    expect(isBlacklisted('shell.sh')).toBe(true);
    expect(isBlacklisted('payload.php')).toBe(true);
    expect(isBlacklisted('rce.js')).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(isBlacklisted('SETUP.EXE')).toBe(true);
    expect(isBlacklisted('Script.BAT')).toBe(true);
  });

  it('respects the path basename only', () => {
    expect(isBlacklisted('uploads/2024/report.pdf')).toBe(false);
    expect(isBlacklisted('uploads/2024/malware.exe')).toBe(true);
  });

  it('allows safe content types', () => {
    expect(isBlacklisted('photo.jpg')).toBe(false);
    expect(isBlacklisted('clip.mp4')).toBe(false);
    expect(isBlacklisted('notes.pdf')).toBe(false);
    expect(isBlacklisted('archive.zip')).toBe(false);
  });

  it('treats null/empty input as not-blacklisted', () => {
    expect(isBlacklisted(null)).toBe(false);
    expect(isBlacklisted(undefined)).toBe(false);
    expect(isBlacklisted('')).toBe(false);
    expect(isBlacklisted('noextension')).toBe(false);
  });

  it('exports an immutable-ish set of expected entries', () => {
    expect(BLACKLIST.has('.exe')).toBe(true);
    expect(BLACKLIST.has('.dll')).toBe(true);
    expect(BLACKLIST.has('.pdf')).toBe(false);
  });
});

describe('makeBlacklistFilter', () => {
  it('rejects a blacklisted upload with FILE_BLACKLISTED', () => {
    const filter = makeBlacklistFilter();
    const cb = vi.fn();
    filter({}, { originalname: 'evil.exe' }, cb);
    expect(cb).toHaveBeenCalledOnce();
    const err = cb.mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('FILE_BLACKLISTED');
    expect(err.status).toBe(403);
  });

  it('passes an allowed upload through with cb(null, true)', () => {
    const filter = makeBlacklistFilter();
    const cb = vi.fn();
    filter({}, { originalname: 'photo.jpg' }, cb);
    expect(cb).toHaveBeenCalledWith(null, true);
  });

  it('chains to a downstream filter when the file is allowed', () => {
    const downstream = vi.fn((req, file, cb) => cb(null, true));
    const filter = makeBlacklistFilter(downstream);
    const cb = vi.fn();
    const file = { originalname: 'photo.jpg' };
    filter({}, file, cb);
    expect(downstream).toHaveBeenCalledOnce();
    expect(downstream).toHaveBeenCalledWith({}, file, cb);
  });

  it('does not chain to downstream when the file is rejected', () => {
    const downstream = vi.fn();
    const filter = makeBlacklistFilter(downstream);
    filter({}, { originalname: 'evil.bat' }, vi.fn());
    expect(downstream).not.toHaveBeenCalled();
  });
});
