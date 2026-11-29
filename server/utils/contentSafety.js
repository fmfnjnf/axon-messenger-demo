// Content safety orchestrator. Three independent capabilities behind
// one ergonomic facade so callers (sendMessage, createChannelPost,
// uploadPhoto) don't need to know about pHash, NSFW models, or
// pattern-matching internals.
//
//   • runImageSafety(filePath)  → { phash, nsfw, knownBadMatch }
//   • runTextSafety(text)       → { hits[] }
//   • runFullSafety(...)        → combined verdict + score JSON ready
//                                 to write into messages.safety_*
//
// Each step is lazy and independently failure-tolerant: if pHash
// fails on a corrupt file the NSFW pass still runs, etc. The combined
// verdict treats any high-severity hit as 'flagged_blocked' and any
// medium as 'flagged_review'.

const path                  = require('path');
const { promisify }         = require('util');
const { imageHash }         = require('image-hash');
const pool                  = require('../db');
const logger                = require('../utils/logger');
const metrics               = require('../utils/metrics');
const { matchTextPatterns } = require('./patternRules');

const imageHashAsync = promisify(imageHash);

// ── pHash ────────────────────────────────────────────────────────
// Returns a 64-bit hex string (16 chars), or null on failure.
async function computePhash(filePath) {
  try {
    const hash = await imageHashAsync(filePath, 16, true);
    return hash;
  } catch (err) {
    logger.warn({ err: err.message, filePath: path.basename(filePath) }, 'phash compute failed');
    return null;
  }
}

// Hamming distance between two same-length hex strings, computed
// nibble-by-nibble (each hex char = 4 bits). Returns the count of
// bits that differ. A pHash threshold of ≤8 bits (out of 64) is a
// reasonable "looks like the same image" cutoff for this hash size.
function hammingHex(a, b) {
  if (!a || !b || a.length !== b.length) return Number.MAX_SAFE_INTEGER;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let xor = (parseInt(a[i], 16) ^ parseInt(b[i], 16));
    while (xor) { d += xor & 1; xor >>= 1; }
  }
  return d;
}

// Compare a freshly-computed pHash against the known-bad list.
// Returns { match: true, row, distance } if a hit is found, or
// { match: false } otherwise. Threshold default 8 bits — tuneable.
async function compareKnownBad(phash, threshold = 8) {
  if (!phash) return { match: false };
  try {
    const { rows } = await pool.query(
      'SELECT id, phash, category, source, reason FROM known_bad_hashes'
    );
    let best = null;
    for (const row of rows) {
      const d = hammingHex(phash, row.phash);
      if (d <= threshold && (!best || d < best.distance)) {
        best = { row, distance: d };
      }
    }
    if (best) {
      // Bump hit-stats. Fire-and-forget — failure here mustn't block
      // the safety verdict.
      pool.query(
        'UPDATE known_bad_hashes SET hit_count = hit_count + 1, last_hit_at = NOW() WHERE id = $1',
        [best.row.id]
      ).catch(() => {});
      metrics.inc('safety.known_bad_match');
      return { match: true, row: best.row, distance: best.distance };
    }
    return { match: false };
  } catch (err) {
    logger.error({ err: err.message }, 'compareKnownBad query failed');
    return { match: false };
  }
}

// ── NSFW classifier — pluggable ──────────────────────────────────
//
// The actual model isn't bundled by default because @vladmandic/nsfwjs
// + @tensorflow/tfjs-node weigh ~200 MB at runtime and require a
// native build (which can break on Windows / minimal Linux images).
// Set NSFW_ENABLED=1 in the env, install the deps, and this module
// dynamically loads the classifier on first use. Without the env var
// it returns `{ skipped: true }` — every other safety check still
// runs, the verdict just doesn't include an NSFW dimension.
//
// To enable in your environment:
//   npm install --prefix server @vladmandic/nsfwjs @tensorflow/tfjs-node
//   export NSFW_ENABLED=1
//
let nsfwModelPromise = null;
async function loadNsfwModel() {
  if (process.env.NSFW_ENABLED !== '1') return null;
  if (!nsfwModelPromise) {
    nsfwModelPromise = (async () => {
      try {
        const tf   = require('@tensorflow/tfjs-node');
        const nsfw = require('nsfwjs');
        const model = await nsfw.load();
        logger.info('NSFW model loaded');
        return { tf, nsfw, model };
      } catch (err) {
        logger.error({ err: err.message }, 'NSFW model load failed; classifier disabled');
        nsfwModelPromise = null; // allow retry on next call
        return null;
      }
    })();
  }
  return nsfwModelPromise;
}

// Returns { skipped: true } if model unavailable, otherwise
// { porn, sexy, hentai, neutral, drawing } each in [0..1].
async function classifyNsfw(filePath) {
  const ctx = await loadNsfwModel();
  if (!ctx) return { skipped: true };
  try {
    const fs    = require('fs');
    const bytes = fs.readFileSync(filePath);
    const tensor = ctx.tf.node.decodeImage(bytes, 3);
    const predictions = await ctx.model.classify(tensor);
    tensor.dispose();
    const out = {};
    for (const p of predictions) out[p.className.toLowerCase()] = p.probability;
    return out;
  } catch (err) {
    logger.warn({ err: err.message, filePath: path.basename(filePath) }, 'NSFW classify failed');
    return { skipped: true, error: err.message };
  }
}

// ── Combined safety check ────────────────────────────────────────
//
// Runs everything that's relevant for the supplied input and returns
// a tidy { verdict, phash, hits, nsfw, knownBad, reasons } object.
// `verdict` is one of:
//   'clean'           — nothing flagged
//   'flagged_review'  — moderator should look (medium-severity hits,
//                       NSFW above review threshold, pattern matches
//                       in non-priority categories)
//   'flagged_blocked' — content is auto-hidden (pre-existing known-bad
//                       hash match, NSFW above block threshold, high-
//                       severity pattern hits in priority categories)
//
// The caller decides what to do with `flagged_blocked` (typically:
// soft-delete and notify sender). `flagged_review` SHOULD result in
// the row showing in the moderator queue but staying visible.
const NSFW_REVIEW_THRESHOLD = 0.55;
const NSFW_BLOCK_THRESHOLD  = 0.85;

async function runFullSafety({ filePath, text }) {
  const reasons = [];
  let verdict   = 'clean';

  // ── Image dimension ─────────────────────────────────────────
  let phash = null;
  let nsfw  = null;
  let knownBad = null;
  if (filePath) {
    phash = await computePhash(filePath);
    knownBad = await compareKnownBad(phash);
    if (knownBad.match) {
      verdict = 'flagged_blocked';
      reasons.push({
        source: 'known_bad_hash',
        category: knownBad.row.category,
        distance: knownBad.distance,
      });
    }
    nsfw = await classifyNsfw(filePath);
    if (!nsfw.skipped) {
      const worst = Math.max(nsfw.porn ?? 0, nsfw.hentai ?? 0);
      if (worst >= NSFW_BLOCK_THRESHOLD) {
        verdict = 'flagged_blocked';
        reasons.push({ source: 'nsfw', score: worst, threshold: 'block' });
        metrics.inc('safety.nsfw_block');
      } else if (worst >= NSFW_REVIEW_THRESHOLD || (nsfw.sexy ?? 0) >= NSFW_BLOCK_THRESHOLD) {
        if (verdict === 'clean') verdict = 'flagged_review';
        reasons.push({ source: 'nsfw', score: worst, threshold: 'review' });
        metrics.inc('safety.nsfw_review');
      }
    }
  }

  // ── Text dimension ─────────────────────────────────────────
  const hits = matchTextPatterns(text);
  if (hits.length) {
    const hasHigh = hits.some(h => h.severity === 'high');
    if (hasHigh) {
      // Block on high-severity priority categories; review otherwise.
      const PRIORITY = new Set(['csam', 'terrorism', 'drugs', 'extremism', 'doxxing']);
      const blockable = hits.find(h => h.severity === 'high' && PRIORITY.has(h.category));
      if (blockable) {
        verdict = 'flagged_blocked';
        reasons.push({ source: 'pattern', rule: blockable.id, severity: 'high' });
        metrics.inc('safety.pattern_block');
      } else {
        if (verdict === 'clean') verdict = 'flagged_review';
        reasons.push({ source: 'pattern', rule: hits[0].id, severity: 'high' });
        metrics.inc('safety.pattern_review');
      }
    } else {
      if (verdict === 'clean') verdict = 'flagged_review';
      reasons.push({ source: 'pattern', rule: hits[0].id, severity: hits[0].severity });
      metrics.inc('safety.pattern_review');
    }
  }

  return {
    verdict,
    phash,
    nsfw: nsfw && !nsfw.skipped ? nsfw : null,
    nsfwSkipped: !!(nsfw && nsfw.skipped),
    knownBad: knownBad?.match ? { category: knownBad.row.category, distance: knownBad.distance } : null,
    hits,
    reasons,
  };
}

module.exports = {
  runFullSafety,
  computePhash,
  classifyNsfw,
  compareKnownBad,
  hammingHex,
};
