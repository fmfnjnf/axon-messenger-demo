// linkPreviewController — GET /api/link-preview?url=<encoded>
//
// Fetches the target URL, extracts Open Graph + title + description
// meta, and returns them as JSON. Results are cached in link_previews
// (migration 033) with a TTL so the same URL isn't re-fetched on every
// chat scroll.
//
// Security notes (SSRF is the big one):
//   • Only http / https schemes allowed.
//   • Hostname must resolve to a non-private, non-loopback, non-link-
//     local IP. We use dns.lookup() and check the result before fetch.
//     Without this, anyone with a chat account could probe the local
//     network (http://192.168.x.x/admin, http://127.0.0.1:6379/, ...).
//   • Response body is read with a hard byte cap so a gigabyte "HTML"
//     payload can't DoS the backend.
//   • 5-second total timeout including redirects.
//   • We follow redirects manually (up to 3 hops), re-validating the
//     host on every hop — otherwise an attacker could point at a
//     public URL that 302s to 169.254.169.254/metadata.
//
// No third-party scraping library: a 40-line regex pass over the head
// covers >95% of OG-capable sites and keeps the dependency surface
// small.

const dns = require('dns').promises;
const net = require('net');
const pool = require('../db');

const TTL_MS            = 1000 * 60 * 60 * 24 * 7;   // 7 days
const FAIL_TTL_MS       = 1000 * 60 * 60;            // 1 h — retry failures sooner
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_BODY_BYTES    = 256 * 1024;                // 256 KB of HTML head
const MAX_REDIRECTS     = 3;

// ── URL + host validation ──────────────────────────────────────────────

function parseSafeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname) return null;
  return u;
}

// Return true if `ip` looks like something we must NOT fetch — private
// ranges, link-local, loopback, multicast, unspecified, and IPv6
// equivalents (including the IPv4-mapped addresses like ::ffff:10.0.0.1).
function isPrivateIp(ip) {
  if (!ip) return true;
  const family = net.isIP(ip);
  if (!family) return true;

  if (family === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10) return true;                                // 10.0.0.0/8
    if (a === 127) return true;                               // 127.0.0.0/8 loopback
    if (a === 0) return true;                                 // 0.0.0.0/8
    if (a === 169 && b === 254) return true;                  // link-local
    if (a === 172 && b >= 16 && b <= 31) return true;         // 172.16.0.0/12
    if (a === 192 && b === 168) return true;                  // 192.168.0.0/16
    if (a >= 224) return true;                                // multicast + reserved
    return false;
  }

  // IPv6
  const lo = ip.toLowerCase();
  if (lo === '::' || lo === '::1') return true;
  // Unique local (fc00::/7) and link-local (fe80::/10)
  const first2 = lo.match(/^[0-9a-f]{1,4}/)?.[0] ?? '';
  const n = parseInt(first2, 16);
  if (Number.isFinite(n)) {
    if ((n & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((n & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((n & 0xff00) === 0xff00) return true; // multicast ff00::/8
  }
  // IPv4-mapped IPv6 like ::ffff:10.0.0.1
  const mapped = lo.match(/^::ffff:([0-9.]+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  return false;
}

async function hostIsPublic(hostname) {
  // dns.lookup follows the OS resolver — whatever /etc/hosts says is
  // what we check against. Pass {all:true} so we see every resolved
  // address, because a split-horizon DNS entry could return one public
  // and one private record and we must reject the whole host if any
  // private IP appears.
  try {
    const results = await dns.lookup(hostname, { all: true });
    if (!results.length) return false;
    for (const r of results) {
      if (isPrivateIp(r.address)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// ── HEAD + body fetch, manual redirect handling ────────────────────────

async function fetchWithGuard(url) {
  let current = url;
  let remaining = MAX_REDIRECTS + 1;
  const ac = new AbortController();
  const abortTimer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);

  try {
    while (remaining-- > 0) {
      const parsed = parseSafeUrl(current);
      if (!parsed) throw new Error('invalid redirect target');
      if (!await hostIsPublic(parsed.hostname)) throw new Error('private address');

      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: ac.signal,
        headers: {
          // Some sites serve different (often better) meta to crawler
          // user-agents. Mimic a social crawler — we ARE one, in spirit.
          'User-Agent':       'AXON-LinkPreview/1.0 (+https://axon.example.test)',
          'Accept':           'text/html,application/xhtml+xml',
          'Accept-Language':  'en,ru;q=0.9',
        },
      });

      // Manual redirect — re-validate the new host.
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error('redirect without location');
        current = new URL(loc, current).toString();
        continue;
      }

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
        throw new Error(`unsupported content-type: ${contentType || 'unknown'}`);
      }

      // Read at most MAX_BODY_BYTES. Node's fetch gives a stream —
      // iterate chunks and stop early once we have enough for the head.
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      while (total < MAX_BODY_BYTES) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
      }
      try { await reader.cancel(); } catch { /* already closed */ }
      const buf = Buffer.concat(chunks, Math.min(total, MAX_BODY_BYTES));
      return { html: buf.toString('utf8'), finalUrl: current };
    }
    throw new Error('too many redirects');
  } finally {
    clearTimeout(abortTimer);
  }
}

// ── Meta extraction ────────────────────────────────────────────────────

function decodeEntities(s) {
  if (!s) return s;
  return s
    .replace(/&amp;/g,  '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g,  "'")
    .replace(/&lt;/g,   '<')
    .replace(/&gt;/g,   '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

// Find the first <meta> in `html` that has the given property/name and
// return its content attribute. Case-insensitive on attr names, order-
// agnostic between property= and content=. Works for OG, Twitter, and
// standard <meta name="description">.
function extractMeta(html, keys) {
  for (const key of keys) {
    const patterns = [
      // property="x" content="y"
      new RegExp(`<meta[^>]*\\b(?:property|name)\\s*=\\s*["']${key}["'][^>]*\\bcontent\\s*=\\s*["']([^"']*)["']`, 'i'),
      // content="y" property="x"
      new RegExp(`<meta[^>]*\\bcontent\\s*=\\s*["']([^"']*)["'][^>]*\\b(?:property|name)\\s*=\\s*["']${key}["']`, 'i'),
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m) return decodeEntities(m[1]);
    }
  }
  return null;
}

function extractTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeEntities(m[1].trim()) : null;
}

function parseOgMeta(html, baseUrl) {
  const title = extractMeta(html, ['og:title', 'twitter:title'])
             || extractTitle(html);
  const description = extractMeta(html, [
    'og:description', 'twitter:description', 'description',
  ]);
  const imageRaw = extractMeta(html, ['og:image:secure_url', 'og:image', 'twitter:image']);
  const siteName = extractMeta(html, ['og:site_name', 'application-name']);

  // Resolve relative image URLs against the final URL we fetched.
  let image = null;
  if (imageRaw) {
    try { image = new URL(imageRaw, baseUrl).toString(); } catch { image = null; }
    // Only accept http(s) images — no data: or javascript: slipping in.
    if (image && !/^https?:\/\//i.test(image)) image = null;
  }

  return {
    title:       title?.slice(0, 300) || null,
    description: description?.slice(0, 600) || null,
    image:       image || null,
    site_name:   siteName?.slice(0, 120) || null,
  };
}

// ── Cache I/O ──────────────────────────────────────────────────────────

async function readCache(url) {
  const { rows } = await pool.query(
    `SELECT title, description, image, site_name, error,
            EXTRACT(EPOCH FROM (NOW() - fetched_at)) * 1000 AS age_ms
     FROM link_previews WHERE url = $1`,
    [url]
  );
  return rows[0] || null;
}

async function writeCache(url, data, error) {
  await pool.query(
    `INSERT INTO link_previews (url, title, description, image, site_name, error, fetched_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (url) DO UPDATE SET
       title = EXCLUDED.title,
       description = EXCLUDED.description,
       image = EXCLUDED.image,
       site_name = EXCLUDED.site_name,
       error = EXCLUDED.error,
       fetched_at = EXCLUDED.fetched_at`,
    [url, data?.title || null, data?.description || null,
     data?.image || null, data?.site_name || null, error || null]
  );
}

function cacheFresh(row) {
  if (!row) return false;
  const ageMs = Number(row.age_ms) || 0;
  const ttl = row.error ? FAIL_TTL_MS : TTL_MS;
  return ageMs < ttl;
}

// ── Controller ─────────────────────────────────────────────────────────

const getLinkPreview = async (req, res) => {
  const raw = req.query.url;
  const parsed = parseSafeUrl(String(raw || ''));
  if (!parsed) {
    return res.status(400).json({ success: false, error: 'invalid url' });
  }
  // Normalise to strip tracking fragments / default ports.
  const url = parsed.toString();

  try {
    const cached = await readCache(url);
    if (cached && cacheFresh(cached)) {
      if (cached.error) {
        // Return empty payload — client treats no-meta as "skip card".
        return res.json({ success: true, data: {
          title: null, description: null, image: null, site_name: null,
        }});
      }
      return res.json({ success: true, data: {
        title:       cached.title,
        description: cached.description,
        image:       cached.image,
        site_name:   cached.site_name,
      }});
    }

    // Cache miss or stale: refetch.
    let data = null;
    let errStr = null;
    try {
      if (!await hostIsPublic(parsed.hostname)) {
        throw new Error('private address');
      }
      const { html, finalUrl } = await fetchWithGuard(url);
      data = parseOgMeta(html, finalUrl);
    } catch (err) {
      errStr = err?.message ? String(err.message).slice(0, 200) : 'fetch failed';
    }

    await writeCache(url, data, errStr).catch((e) => {
      // Cache write is best-effort; log and continue.
      console.error('link-preview cache write:', e);
    });

    return res.json({ success: true, data: data || {
      title: null, description: null, image: null, site_name: null,
    }});
  } catch (err) {
    console.error('getLinkPreview error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { getLinkPreview };
