const path = require('path');
const fs   = require('fs');
const fsp  = fs.promises;
const os   = require('os');

// sharp is optional at package level — if libvips' HEIF decoder is
// missing on the host, we still boot and degrade to "reject HEIC with
// a helpful error" instead of crashing the whole server on require().
let sharp = null;
try {
  sharp = require('sharp');
} catch (_) {
  console.log('sharp module not found — HEIC uploads will be rejected with a 415');
}

// ── Output profile ─────────────────────────────────────────────────────────
// quality 85 is the same point Telegram/Discord land on — visually
// indistinguishable from the source HEIC on a phone screen, ~80% size
// reduction vs a quality 95 JPEG. mozjpeg-compatible encoder (shipped
// with sharp) for ~10% extra size reduction at equal quality.
const JPEG_QUALITY = 85;

// ── Concurrency budget ─────────────────────────────────────────────────────
// HEIC decode is HEVC which is genuinely heavy — about 100-400 ms per
// photo on a modern core. We cap parallelism so a burst of shared
// memories from a family chat can't starve the Node HTTP loop. Same
// formula as the video-note transcoder: leave one core free, never
// exceed 4 so RAM (sharp buffers decoded frames) stays bounded.
const CPU_COUNT      = Math.max(1, os.cpus().length);
const MAX_CONCURRENT = Math.max(1, Math.min(4, CPU_COUNT - 1));
const MAX_QUEUE_DEPTH = MAX_CONCURRENT * 4;

if (sharp) {
  console.log(
    `[heic-convert] ready: concurrency=${MAX_CONCURRENT}, queue cap=${MAX_QUEUE_DEPTH}, output=JPEG q${JPEG_QUALITY}`
  );
}

// ── Semaphore ──────────────────────────────────────────────────────────────
// Identical pattern to videoNoteTranscoder — _running counts owned
// slots, _release() either hands the slot to the next waiter or gives
// it up, so the count never exceeds MAX_CONCURRENT under contention.
let _running = 0;
let _waitQueue = [];

function _acquire() {
  if (_running < MAX_CONCURRENT) { _running++; return Promise.resolve(); }
  if (_waitQueue.length >= MAX_QUEUE_DEPTH) return Promise.reject(new Error('HEIC_QUEUE_FULL'));
  return new Promise(resolve => _waitQueue.push(resolve));
}
function _release() {
  const next = _waitQueue.shift();
  if (next) next();
  else _running = Math.max(0, _running - 1);
}

function getQueueStats() {
  return {
    running: _running,
    waiting: _waitQueue.length,
    maxConcurrent: MAX_CONCURRENT,
    maxQueueDepth: MAX_QUEUE_DEPTH,
  };
}

// ── File-shape predicate ───────────────────────────────────────────────────
// Multer gives us both `mimetype` (from the client's Content-Type — spoofable
// but usually correct for iOS Photos) and `originalname`. Cross-check both
// so an iPhone that sent `application/octet-stream` but ".heic" extension
// still routes through the converter.
const HEIC_MIMES = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']);
const HEIC_EXTS  = new Set(['.heic', '.heif']);

function isHeic(file) {
  if (!file) return false;
  const mime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
  if (HEIC_MIMES.has(mime)) return true;
  const ext = path.extname(file.originalname || '').toLowerCase();
  return HEIC_EXTS.has(ext);
}

/**
 * Transcode a HEIC/HEIF file on disk to a JPEG alongside it.
 * Returns `{ filename, path, url, mime, size }` for the new JPEG and
 * deletes the original on success.
 *
 * On failure (sharp missing, libheif can't decode, corrupt input,
 * queue saturated), returns `null` — caller decides whether to
 * surface a 415 to the user or best-effort deliver the raw file.
 *
 * @param {object} file a multer req.file object
 * @param {string} uploadsDir absolute path where the jpeg should live
 * @returns {Promise<null | { filename, path, url, mime, size }>}
 */
async function convertHeicToJpeg(file, uploadsDir) {
  if (!sharp || !file) return null;

  try {
    await _acquire();
  } catch (_) {
    console.warn('[heic-convert] queue full — caller will see HEIC rejected');
    return null;
  }

  // Keep the original msg_<ts>_<rand> stem so media-library ordering
  // doesn't reshuffle — we only swap the extension to .jpg.
  const origBase = path.basename(file.path, path.extname(file.path));
  const outName  = `${origBase}.jpg`;
  const outPath  = path.join(uploadsDir, outName);

  try {
    // .rotate() with no arg honours EXIF Orientation so portrait shots
    // don't arrive sideways on Android. .withMetadata({ orientation: 1 })
    // then resets the stored orientation so downstream renderers don't
    // double-rotate. Stripping other metadata (GPS, device) protects
    // the sender's privacy by default.
    await sharp(file.path)
      .rotate()
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
      .withMetadata({ orientation: 1 })
      .toFile(outPath);

    const stat = await fsp.stat(outPath);
    await fsp.unlink(file.path).catch(() => {});
    return {
      filename: outName,
      path:     outPath,
      url:      `/uploads/${outName}`,
      mime:     'image/jpeg',
      size:     stat.size,
    };
  } catch (err) {
    console.warn('[heic-convert] decode failed:', err.message);
    await fsp.unlink(outPath).catch(() => {}); // clean up partial
    return null;
  } finally {
    _release();
  }
}

module.exports = { isHeic, convertHeicToJpeg, getQueueStats };
