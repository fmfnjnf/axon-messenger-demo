const path = require('path')
const fs   = require('fs')
const pool = require('../db')

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads')

// Subdirectories to search when the file is not in the root uploads folder
const UPLOAD_SUBDIRS = ['video_notes', 'voices']

/**
 * GET /api/files/:filename
 * GET /api/files/:filename?download=true
 *
 * Serves a file from /uploads (or known subdirectories) only if the
 * authenticated user is a member of the chat that contains the message
 * referencing this file.
 *
 * ?download=true  → Content-Disposition: attachment  (browser saves file)
 * (default)       → Content-Disposition: inline      (browser renders/plays)
 */
const serveFile = async (req, res) => {
  try {
    // Strip any directory traversal — only the bare filename is allowed
    const filename = path.basename(req.params.filename)

    // 1. Find the file — check root uploads dir then known subdirectories
    let filePath = null
    for (const dir of [UPLOADS_DIR, ...UPLOAD_SUBDIRS.map(s => path.join(UPLOADS_DIR, s))]) {
      const candidate = path.join(dir, filename)
      if (fs.existsSync(candidate)) { filePath = candidate; break }
    }

    if (!filePath) {
      return res.status(404).json({ success: false, error: 'File not found' })
    }

    // Build the DB-relative path (e.g. /uploads/video_notes/vidnote_x.webm)
    const relPath = '/' + path.relative(path.join(__dirname, '..'), filePath).replace(/\\/g, '/')

    // 2. Check if requester is admin/moderator — they bypass membership checks
    //    so they can review photos attached to reported messages.
    const { rows: userRows } = await pool.query(
      'SELECT role FROM users WHERE id = $1',
      [req.user.id]
    )
    const isPrivileged = userRows.length && ['admin', 'moderator'].includes(userRows[0].role)

    // Allow access if the file is used as an avatar by any user
    const { rows: avatarRows } = await pool.query(
      'SELECT id FROM users WHERE avatar_url = $1 LIMIT 1',
      [relPath]
    )
    if (avatarRows.length) {
      // Avatar files are accessible to any authenticated user
    } else if (isPrivileged) {
      // Verify the file belongs to at least one message or channel post (including
      // soft-deleted ones so admins can still view evidence after moderation).
      const { rows: msgRows } = await pool.query(
        `SELECT id FROM messages WHERE (file_url = $1 OR voice_url = $1 OR video_note_url = $1) LIMIT 1`,
        [relPath]
      )
      if (!msgRows.length) {
        const { rows: postRows } = await pool.query(
          `SELECT id FROM channel_posts WHERE (image_url = $1 OR video_note_url = $1 OR voice_url = $1) LIMIT 1`,
          [relPath]
        )
        if (!postRows.length) {
          return res.status(404).json({ success: false, error: 'File not found' })
        }
      }
    } else {
      // 3. Regular users: file must belong to a non-deleted message in a chat they belong to,
      //    OR a channel post in a channel they subscribe to (or own).
      const { rows: msgRows } = await pool.query(
        `SELECT chat_id FROM messages
         WHERE (file_url = $1 OR voice_url = $1 OR video_note_url = $1) AND is_deleted = FALSE
         LIMIT 1`,
        [relPath]
      )

      if (msgRows.length) {
        const { chat_id } = msgRows[0]
        const { rows: memberRows } = await pool.query(
          'SELECT id FROM chat_members WHERE chat_id = $1 AND user_id = $2',
          [chat_id, req.user.id]
        )
        if (!memberRows.length) {
          return res.status(403).json({ success: false, error: 'Access denied' })
        }
      } else {
        // Check channel_posts — accessible to subscribers and the channel owner.
        // voice_url was added in migration 024; omitting it here 404s every
        // voice post for non-staff subscribers.
        const { rows: postRows } = await pool.query(
          `SELECT cp.channel_id FROM channel_posts cp
           WHERE (cp.image_url = $1 OR cp.video_note_url = $1 OR cp.voice_url = $1)
           LIMIT 1`,
          [relPath]
        )
        if (!postRows.length) {
          return res.status(404).json({ success: false, error: 'File not found' })
        }
        const { channel_id } = postRows[0]
        const { rows: accessRows } = await pool.query(
          `SELECT 1 FROM channel_subscribers WHERE channel_id = $1 AND user_id = $2
           UNION ALL
           SELECT 1 FROM channels WHERE id = $1 AND created_by = $2
           LIMIT 1`,
          [channel_id, req.user.id]
        )
        if (!accessRows.length) {
          return res.status(403).json({ success: false, error: 'Access denied' })
        }
      }
    }

    // 4. Set Content-Disposition based on ?download param
    const isDownload = req.query.download === 'true'
    res.setHeader(
      'Content-Disposition',
      isDownload ? `attachment; filename="${filename}"` : 'inline'
    )

    // 5. Cache-Control. Every uploaded asset (photo_*, vidnote_*, voice_*)
    // gets a unique, content-addressable filename from multer — these
    // bytes never change once written. Once the authenticated user has
    // pulled them, the browser can serve subsequent renders from its own
    // cache without coming back here.
    //
    // Rationale per directive:
    //   private    — auth-protected; never let a shared proxy/CDN store
    //                a copy that another user could be served.
    //   max-age    — 24 h. The client side already evicts blob URLs and
    //                state when chats unmount; this caps how long the
    //                browser may keep a file after the user lost access
    //                (kicked from a chat, etc.). They've already seen
    //                the content once, so the leak window is bounded
    //                and the bytes are nothing they didn't have.
    //   immutable  — promises the browser nothing at this URL will ever
    //                change, so it skips the conditional revalidation
    //                round-trip (no If-Modified-Since / If-None-Match
    //                request) entirely. Uniqueness of the filename
    //                guarantees this.
    //
    // The companion `servePublicPhoto` (avatars) has shipped with the
    // same 24 h max-age for over a year without regressions; this just
    // extends the same contract to the auth-gated assets that were
    // re-fetched on every scroll.
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable')

    return res.sendFile(filePath)
  } catch (err) {
    console.error('serveFile error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

/**
 * POST /api/files/upload
 * Accepts a single image (field name: "photo"), saves it to /uploads,
 * and returns the relative path so the client can build an absolute URL.
 *
 * Verifies the file is actually on disk after multer — a silent disk/FS
 * failure used to leave the DB pointing at a path that served a 404,
 * which is how the "broken image after upload" bug surfaced in the UI.
 *
 * Returns the path under /api/files/public/ instead of /uploads/ so
 * Nginx (which typically proxies /api/* to the backend but serves
 * /uploads/* from the frontend build directory where these files do
 * not exist) doesn't 404 avatar/photo requests.
 */
const uploadPhoto = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded' })
    }
    const absPath = req.file.path
    if (!fs.existsSync(absPath) || fs.statSync(absPath).size === 0) {
      console.error('uploadPhoto: multer reported success but file is missing or empty', { absPath, file: req.file })
      return res.status(500).json({ success: false, error: 'Upload saved no bytes — please try again' })
    }
    const url = `/api/files/public/${req.file.filename}`
    console.log('uploadPhoto saved', { url, bytes: req.file.size, mimetype: req.file.mimetype })
    return res.json({ success: true, data: { url } })
  } catch (err) {
    console.error('uploadPhoto error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

/**
 * GET /api/files/public/:filename
 *
 * Auth-free endpoint for avatars and chat photos. Restricted to the
 * "photo_*" naming scheme produced by uploadPhoto so nobody can pull
 * voice messages, video notes, or message attachments through here.
 * Bundled under /api/ so reverse proxies that only forward /api/* to
 * the backend still resolve it.
 */
const PHOTO_FILENAME = /^photo_\d+_[a-z0-9]+\.(jpg|jpeg|png|webp|gif)$/i

const servePublicPhoto = (req, res) => {
  try {
    const filename = path.basename(req.params.filename || '')
    if (!PHOTO_FILENAME.test(filename)) {
      return res.status(403).json({ success: false, error: 'Forbidden' })
    }
    const filePath = path.join(UPLOADS_DIR, filename)
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: 'File not found' })
    }
    res.setHeader('Cache-Control', 'public, max-age=86400')
    return res.sendFile(filePath)
  } catch (err) {
    console.error('servePublicPhoto error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

module.exports = { serveFile, uploadPhoto, servePublicPhoto }
