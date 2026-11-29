// fileSignature — magic-byte verification for uploaded files.
//
// Multer's fileFilter runs BEFORE the file is written, but the MIME
// type it checks comes straight from the client's Content-Type header
// — which any hostile client forges trivially. By the time our
// handler sees req.file.path, the bytes are on disk with whatever
// content the caller sent. This middleware re-opens the file, reads
// the leading bytes, and confirms they start with a known signature
// for the expected family (image|audio|video|document). Mismatch →
// unlink + 400.
//
// This is not a malware scanner — it's a shape check. A valid PNG
// with a polyglot payload still passes. For the threat model flagged
// in the audit (someone uploading .exe / .sh disguised as an image),
// shape-matching is the correct layer.
//
// Document family notes:
//   • ZIP magic (PK\x03\x04) covers plain .zip AND Office OOXML
//     formats (.docx/.xlsx/.pptx) because they are ZIP containers.
//     We can't distinguish them by magic alone; the extension is
//     trusted for that distinction (checked separately by the caller
//     or post-validation on filename).
//   • TXT has no magic bytes. We allow it when the extension is .txt
//     AND the first 1 KB doesn't contain null bytes (quick heuristic
//     that filters binary payloads that were just renamed to .txt).

const fs = require('fs');
const path = require('path');
const fsp = fs.promises;

const SIGNATURES = [
  // Images ─────────────────────────────────────────────────────────
  { off: 0, hex: 'ffd8ff',           mime: 'image/jpeg' },
  { off: 0, hex: '89504e470d0a1a0a', mime: 'image/png'  },
  { off: 0, hex: '474946383761',     mime: 'image/gif'  },
  { off: 0, hex: '474946383961',     mime: 'image/gif'  },
  { off: 0, hex: '52494646',         mime: 'image/webp', tailCheck: 'WEBP' },
  // HEIC / HEIF — iPhone's default camera format since iOS 11 (2017).
  // Shares the ISO BMFF container with MP4/MOV: magic is `ftyp` at
  // offset 4 and the 4-byte brand at 8..12 disambiguates. Accepting the
  // full family so iCloud/Photos exports land correctly.
  //   • heic / heix — still image with HEVC payload
  //   • hevc / hevx — image sequence (animated) with HEVC payload
  //   • heis / heim — single-track HEIF variants
  //   • mif1 / msf1 — generic HEIF brand (single image / image sequence)
  // tailAny uses the first 3 chars of each brand ('hei', 'hev', 'mif',
  // 'msf'), matching how the existing MP4 entry works. heicConverter.js
  // transcodes these to JPEG before the message is persisted so
  // non-Apple clients (Android/Chrome/Firefox) can render them.
  { off: 4, hex: '66747970',         mime: 'image/heic',
    tailAny: ['hei', 'hev', 'mif', 'msf'] },

  // Audio ──────────────────────────────────────────────────────────
  { off: 0, hex: '4f676753',         mime: 'audio/ogg'  },
  { off: 0, hex: '52494646',         mime: 'audio/wav',  tailCheck: 'WAVE' },
  { off: 0, hex: '494433',           mime: 'audio/mpeg' },
  { off: 0, hex: 'fffb',             mime: 'audio/mpeg' },
  { off: 0, hex: 'fff3',             mime: 'audio/mpeg' },
  { off: 0, hex: 'fff2',             mime: 'audio/mpeg' },
  { off: 0, hex: '1a45dfa3',         mime: 'audio/webm' },
  { off: 0, hex: '1a45dfa3',         mime: 'video/webm' },

  // Video ──────────────────────────────────────────────────────────
  { off: 4, hex: '66747970',         mime: 'video/mp4',
    tailAny: ['mp4', 'iso', 'avc', 'm4v', 'qt '] },
  { off: 4, hex: '66747970',         mime: 'video/quicktime',
    tailAny: ['qt ', 'mp4'] },

  // Documents ──────────────────────────────────────────────────────
  { off: 0, hex: '25504446',           mime: 'application/pdf' },              // %PDF
  { off: 0, hex: '504b0304',           mime: 'application/zip' },              // PK.. — .zip/.docx/.xlsx/.pptx
  { off: 0, hex: '504b0506',           mime: 'application/zip' },              // Empty zip
  { off: 0, hex: '504b0708',           mime: 'application/zip' },              // Spanned zip
  { off: 0, hex: '526172211a0700',     mime: 'application/x-rar-compressed' }, // Rar! v1.5+
  { off: 0, hex: '526172211a070100',   mime: 'application/x-rar-compressed' }, // v5+
  { off: 0, hex: '377abcaf271c',       mime: 'application/x-7z-compressed' },
];

// Enough to cover every magic above (max offset 4 + 8 bytes = 12) plus
// headroom for the tailCheck at 8..12 on RIFF/ISO BMFF.
const HEAD_BYTES = 16;
const TXT_SNIFF_BYTES = 1024;

// Extensions that map to plain-text content (no magic bytes). Each
// entry caps which `.ext` can opt into the "null-byte sniff" accept
// path when family === 'document'.
const TEXT_EXTS = new Set(['.txt']);

// Extensions we trust are document archives / office files even
// though their magic is indistinguishable from plain .zip.
const DOC_ZIP_EXTS = new Set(['.zip', '.docx', '.xlsx', '.pptx']);

async function readHead(p, n = HEAD_BYTES) {
  const fd = await fsp.open(p, 'r');
  try {
    const buf = Buffer.alloc(n);
    await fd.read(buf, 0, n, 0);
    return buf;
  } finally {
    await fd.close();
  }
}

function matches(head, sig) {
  const wanted = Buffer.from(sig.hex, 'hex');
  const slice  = head.slice(sig.off, sig.off + wanted.length);
  if (!slice.equals(wanted)) return false;

  if (sig.tailCheck) {
    return head.slice(8, 12).toString('ascii') === sig.tailCheck;
  }
  if (sig.tailAny) {
    const brand = head.slice(8, 12).toString('ascii').toLowerCase();
    return sig.tailAny.some(t => brand.startsWith(t.toLowerCase().slice(0, 3)));
  }
  return true;
}

// Heuristic for plain-text validation: read the first KB and reject
// if it contains NULs. Real text files don't, binaries almost always
// do somewhere in their header. Not bullet-proof but catches the
// "rename payload.exe to payload.txt" case we actually care about.
async function looksLikeText(p) {
  const head = await readHead(p, TXT_SNIFF_BYTES);
  return !head.includes(0);
}

/**
 * Express middleware factory. Place AFTER `multer.single(...)` and
 * BEFORE the route handler.
 *
 *   router.post('/foo',
 *     upload.single('image'),
 *     verifyFileSignature('image'),
 *     handler
 *   )
 *
 * @param {'image' | 'audio' | 'video' | 'document' | 'any'} expectedFamily
 *   'any' accepts anything that matches one of the known signatures —
 *   useful for the unified attachment endpoint where the caller picks
 *   the category AFTER we've verified shape.
 */
function verifyFileSignature(expectedFamily) {
  const supported = ['image', 'audio', 'video', 'document', 'any'];
  if (!supported.includes(expectedFamily)) {
    throw new Error(`verifyFileSignature: unsupported family ${expectedFamily}`);
  }

  // Pre-filter the signature set so the hot path is just an array scan.
  const familyPrefix = (fam) => fam === 'document'
    ? ['application/pdf', 'application/zip', 'application/x-rar-compressed', 'application/x-7z-compressed']
    : [fam + '/'];

  const candidates = expectedFamily === 'any'
    ? SIGNATURES
    : SIGNATURES.filter(s => {
        const prefs = familyPrefix(expectedFamily);
        return prefs.some(p => s.mime.startsWith(p) || s.mime === p);
      });

  return async function verifyFileSignatureMw(req, res, next) {
    if (!req.file) return next();

    try {
      const ext = path.extname(req.file.originalname || '').toLowerCase();

      // Text file special path — no magic bytes, just a null-byte sniff.
      if (expectedFamily === 'document' || expectedFamily === 'any') {
        if (TEXT_EXTS.has(ext)) {
          const ok = await looksLikeText(req.file.path);
          if (!ok) {
            await fsp.unlink(req.file.path).catch(() => {});
            return res.status(400).json({ success: false, error: 'Text file contains binary content' });
          }
          return next();
        }
      }

      const head = await readHead(req.file.path);
      let hit = candidates.some(c => matches(head, c));

      // Office OOXML docs share the plain ZIP magic. If the ZIP magic
      // matched and the extension is a known document archive, accept.
      if (!hit && (expectedFamily === 'document' || expectedFamily === 'any')) {
        if (DOC_ZIP_EXTS.has(ext)) {
          hit = SIGNATURES
            .filter(s => s.mime === 'application/zip')
            .some(c => matches(head, c));
        }
      }

      if (!hit) {
        await fsp.unlink(req.file.path).catch(() => {});
        return res.status(400).json({
          success: false,
          error: 'File content does not match its declared type',
        });
      }
      return next();
    } catch (err) {
      console.error('verifyFileSignature error:', err);
      await fsp.unlink(req.file.path).catch(() => {});
      return res.status(500).json({ success: false, error: 'Upload verification failed' });
    }
  };
}

module.exports = { verifyFileSignature };
