const { recoverUtf8Filename } = require('../utils/filename');

describe('recoverUtf8Filename', () => {
  it('returns falsy input untouched', () => {
    expect(recoverUtf8Filename('')).toBe('');
    expect(recoverUtf8Filename(null)).toBe(null);
    expect(recoverUtf8Filename(undefined)).toBe(undefined);
  });

  it('passes ASCII-only filenames through unchanged', () => {
    expect(recoverUtf8Filename('report.pdf')).toBe('report.pdf');
    expect(recoverUtf8Filename('a-b_c.123.tar.gz')).toBe('a-b_c.123.tar.gz');
  });

  it('recovers Cyrillic filenames mangled by latin1 decoding', () => {
    // What busboy produces when "отчёт.pdf" arrives as raw UTF-8 bytes
    // but is decoded as latin1.
    const utf8Bytes = Buffer.from('отчёт.pdf', 'utf8');
    const mangled = utf8Bytes.toString('latin1');
    expect(recoverUtf8Filename(mangled)).toBe('отчёт.pdf');
  });

  it('recovers emoji filenames mangled by latin1 decoding', () => {
    const utf8Bytes = Buffer.from('photo-📸.jpg', 'utf8');
    const mangled = utf8Bytes.toString('latin1');
    expect(recoverUtf8Filename(mangled)).toBe('photo-📸.jpg');
  });

  it('leaves already-UTF-8 filenames unchanged (RFC 5987 path)', () => {
    // Names that came in via filename*=UTF-8'' already arrive as proper
    // UTF-8 strings — re-decoding them as latin1 would corrupt them.
    expect(recoverUtf8Filename('отчёт.pdf')).toBe('отчёт.pdf');
    expect(recoverUtf8Filename('文档.docx')).toBe('文档.docx');
    expect(recoverUtf8Filename('📸.jpg')).toBe('📸.jpg');
  });
});
