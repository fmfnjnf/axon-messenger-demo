// fileBlacklist — hard rejection list for executable / scriptable
// extensions. Used in multer fileFilter so a rogue upload is stopped
// BEFORE multer writes the bytes to disk. We don't even give the
// server the chance to keep a .exe on /uploads.
//
// Rationale: even though /uploads is served as static content (no
// PHP/CGI interpreter), a landed .exe can still be downloaded by
// another user and executed on their desktop. Keep the surface zero.
//
// Not exhaustive — a determined attacker can always rename. The
// defense-in-depth layer is magic-byte verification (see
// middleware/fileSignature.js) which reads the file's actual content
// after upload. This list just stops the most obvious cases cheaply.

const BLACKLIST = new Set([
  '.exe', '.msi',
  '.bat', '.cmd',
  '.sh',
  '.php',
  '.js',
  '.py',
  '.pl',
  '.dll',
  '.so',
  '.config',
]);

const path = require('path');

function extOf(filename) {
  return path.extname(String(filename || '')).toLowerCase();
}

function isBlacklisted(filename) {
  return BLACKLIST.has(extOf(filename));
}

// multer fileFilter — invoked per file. We throw a synthetic Error
// whose message the /api/files error middleware translates into a 403.
// Using `cb(error)` stops multer from saving; the file is never on
// disk so there's nothing to clean up.
function makeBlacklistFilter(nextFilter) {
  return (req, file, cb) => {
    if (isBlacklisted(file.originalname)) {
      const err = new Error('File type is not allowed');
      err.code = 'FILE_BLACKLISTED';
      err.status = 403;
      return cb(err);
    }
    if (typeof nextFilter === 'function') return nextFilter(req, file, cb);
    return cb(null, true);
  };
}

module.exports = { BLACKLIST, isBlacklisted, makeBlacklistFilter };
