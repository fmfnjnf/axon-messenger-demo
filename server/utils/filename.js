// filename — recover UTF-8 from multer/busboy's latin1-decoded
// originalname header.
//
// The HTTP multipart filename field is raw bytes. busboy's default
// decodes them as latin1, which is a no-op for ASCII but turns any
// UTF-8 Cyrillic / emoji / CJK byte sequence into visible mojibake
// ("отчёт.pdf" → "Ð¾Ñ‚Ñ‡Ñ‘Ñ‚.pdf"). We fix it at the one ingress
// point — the controller that stores file_name into the DB — so
// every downstream consumer (UI, download attribute, search) reads
// correct text without knowing about this quirk.
//
// RFC 5987 `filename*=UTF-8''...` already arrives as proper UTF-8
// from busboy, in which case the JS string has chars > U+00FF and
// we must NOT re-encode (Buffer.from(str, 'latin1') would truncate
// the high byte and destroy the name). The > 255 probe distinguishes
// the two cases reliably.
function recoverUtf8Filename(name) {
  if (!name) return name;
  for (let i = 0; i < name.length; i++) {
    if (name.charCodeAt(i) > 255) return name;  // already proper UTF-8
  }
  return Buffer.from(name, 'latin1').toString('utf8');
}

module.exports = { recoverUtf8Filename };
