const path = require('path');
const fs   = require('fs');
const os   = require('os');

// fluent-ffmpeg is optional at the package level (same pattern voiceController
// uses) so the server boots even on a machine without ffmpeg — transcodeVideoNote
// will simply return the original file untouched in that case.
let ffmpeg = null;
try {
  ffmpeg = require('fluent-ffmpeg');
} catch (_) {
  console.log('FFmpeg module not found — video notes will be stored as-is');
}

// ── Output profile ─────────────────────────────────────────────────────────
// 320×320 square covers every UI — VideoNotePlayer renders the blob inside a
// 220px CSS-masked circle on desktop and ~180px on mobile, so we never need
// more than 320px. 600 kbps H.264 baseline + 64 kbps mono AAC lands a 60-second
// note at ~5 MB regardless of source device (iPhone vs Pixel vs Chromium
// laptop), replacing the 50+ MB raw files iOS Safari produces when it ignores
// the client's videoBitsPerSecond hint.
const SIZE      = 320;
const FPS_CAP   = 30;
const V_BITRATE = '600k';
const A_BITRATE = '64k';

// ── Concurrency budget ─────────────────────────────────────────────────────
// We want two guarantees under burst (5-10 simultaneous notes):
//   1. Node's HTTP/socket.io loop never starves — always leave ≥1 core free.
//   2. No ffmpeg thread-thrash: each encode uses exactly ONE x264 thread, and
//      total in-flight encodes ≤ free cores, so we saturate CPU without
//      context-switching tax.
// Capping at 4 keeps disk I/O and RAM bounded on bigger boxes (each ffmpeg
// holds ~50 MB RSS; 4 × 50 = 200 MB is comfortable on any server).
const CPU_COUNT      = Math.max(1, os.cpus().length);
const MAX_CONCURRENT = Math.max(1, Math.min(4, CPU_COUNT - 1));

// Admission control. Once more than MAX_QUEUE_DEPTH jobs are already waiting,
// new arrivals skip transcoding entirely and deliver the raw upload instead
// of piling pending FFmpeg processes' input buffers into memory. Choosing
// 4× concurrency keeps the tail latency bounded: worst-case a queued job
// waits ≈ 4 × avg_encode_ms before its slot opens.
const MAX_QUEUE_DEPTH = MAX_CONCURRENT * 4;

if (ffmpeg) {
  console.log(
    `[video-note] transcoder ready: concurrency=${MAX_CONCURRENT}, ` +
    `queue cap=${MAX_QUEUE_DEPTH}, preset=veryfast, threads=1/encode`
  );
}

// ── Semaphore ──────────────────────────────────────────────────────────────
// Slot invariant: `_running` counts slots currently owned by a caller (either
// mid-encode or just woken up and about to start). On _release() we either
// hand the slot to the next waiter (no decrement) or give it up (decrement)
// — so _running never exceeds MAX_CONCURRENT.
let _running   = 0;
let _waitQueue = [];

function _acquire() {
  if (_running < MAX_CONCURRENT) {
    _running++;
    return Promise.resolve();
  }
  if (_waitQueue.length >= MAX_QUEUE_DEPTH) {
    return Promise.reject(new Error('TRANSCODE_QUEUE_FULL'));
  }
  return new Promise(resolve => _waitQueue.push(resolve));
}

function _release() {
  const next = _waitQueue.shift();
  if (next) {
    next();             // hand our slot off — _running stays at its current value
  } else {
    _running = Math.max(0, _running - 1);
  }
}

function getQueueStats() {
  return {
    running:       _running,
    waiting:       _waitQueue.length,
    maxConcurrent: MAX_CONCURRENT,
    maxQueueDepth: MAX_QUEUE_DEPTH,
  };
}

// ── Actual ffmpeg invocation ───────────────────────────────────────────────
function _runFfmpeg(inputPath, outPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoCodec('libx264')
      .videoBitrate(V_BITRATE)
      .audioCodec('aac')
      .audioBitrate(A_BITRATE)
      .audioChannels(1)
      .audioFrequency(44100)
      .fps(FPS_CAP)
      // Comma inside min() must be escaped because ffmpeg parses commas
      // as filter-chain separators at the top level of -vf.
      .videoFilters([
        'crop=min(iw\\,ih):min(iw\\,ih)',
        `scale=${SIZE}:${SIZE}`,
      ])
      .outputOptions([
        '-profile:v', 'baseline',
        '-level',     '3.1',
        // veryfast is ~4-5× faster than `fast` at a barely-perceptible
        // quality cost on a 320×320 target — ideal for short UGC clips.
        '-preset',    'veryfast',
        // One thread per encode: when N encodes run in parallel, the kernel
        // scheduler gets N single-threaded jobs instead of N × cpu_count
        // threads fighting for cache lines. Empirically 2-3× better tail
        // latency under burst.
        '-threads',   '1',
        // Loose CBR ceiling — the rate-controller targets V_BITRATE but is
        // allowed short bursts up to 700k when motion spikes, avoiding the
        // visible blocking that a hard 600k cap produces.
        '-maxrate',   '700k',
        '-bufsize',   '1200k',
        '-pix_fmt',   'yuv420p',     // Safari refuses 4:2:2 / 4:4:4
        '-movflags',  '+faststart',  // moov atom up front → progressive playback
      ])
      .format('mp4')
      .on('end',   resolve)
      .on('error', reject)
      .save(outPath);
  });
}

/**
 * Transcode a freshly-uploaded video note to the canonical profile (MP4 /
 * H.264 baseline / AAC mono / 320×320 centre-crop / 30 fps) in place under
 * the same uploads/video_notes directory.
 *
 * Admission-controlled via an internal semaphore — at most MAX_CONCURRENT
 * encodes run at once; up to MAX_QUEUE_DEPTH more wait. Callers above the
 * combined limit get their raw upload back (transcoded === false) so bursts
 * degrade gracefully instead of OOMing the box.
 *
 * On success: the original file on `inputPath` is deleted, and the returned
 * object points at the new .mp4.
 *
 * On any failure (ffmpeg missing, codec error, input corrupt, queue full):
 * the original file is left on disk and returned — the message still gets
 * delivered in whatever format the client uploaded.
 *
 * The caller should treat the returned `path` as the new source of truth
 * (update `req.file.path` / `req.file.filename`) so any later error-path
 * unlink cleans up the actual stored file.
 *
 * @param {string} inputPath absolute path on disk of the uploaded raw video
 * @param {string} uploadsDir absolute path to the uploads/video_notes directory
 * @returns {Promise<{ filename: string, path: string, url: string, transcoded: boolean }>}
 */
async function transcodeVideoNote(inputPath, uploadsDir) {
  const origFilename = path.basename(inputPath);
  const fallback = {
    filename: origFilename,
    path:     inputPath,
    url:      `/uploads/video_notes/${origFilename}`,
    transcoded: false,
  };

  if (!ffmpeg) return fallback;

  try {
    await _acquire();
  } catch (_) {
    // Queue full. Deliver raw so the user isn't punished for arriving
    // during a burst — modern browsers play both WebM and MP4 directly.
    console.warn('[video-note] queue full — delivering raw');
    return fallback;
  }

  const outName = `vidnote_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`;
  const outPath = path.join(uploadsDir, outName);

  try {
    await _runFfmpeg(inputPath, outPath);
    fs.unlink(inputPath, () => {});
    return {
      filename: outName,
      path:     outPath,
      url:      `/uploads/video_notes/${outName}`,
      transcoded: true,
    };
  } catch (err) {
    console.warn('[video-note] transcode failed, delivering raw:', err.message);
    fs.unlink(outPath, () => {});
    return fallback;
  } finally {
    _release();
  }
}

module.exports = { transcodeVideoNote, getQueueStats };
