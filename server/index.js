require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');

// Ensure uploads directories exist
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
const videoNotesDir = path.join(__dirname, 'uploads', 'video_notes');
if (!fs.existsSync(videoNotesDir)) fs.mkdirSync(videoNotesDir, { recursive: true });

const pool                           = require('./db');
const { startCleanupJob }            = require('./config/cleanup');
const { startScheduledDispatcher }   = require('./utils/scheduledDispatcher');
const securityHeaders                = require('./middleware/security');
const logger                         = require('./utils/logger');
const metrics                        = require('./utils/metrics');

// ── Boot-time environment guardrails ──────────────────────────────────
// Fail fast in production when critical secrets / URLs aren't set, so
// a misconfigured deploy dies obviously instead of silently falling
// back to dev defaults. In dev we just log a warning so the local
// flow stays frictionless.
const IS_PROD = process.env.NODE_ENV === 'production';

if (!process.env.CLIENT_URL) {
  if (IS_PROD) {
    console.error('FATAL: CLIENT_URL must be set in production (required by CORS + socket.io origin check).');
    process.exit(1);
  } else {
    console.warn('[boot] CLIENT_URL not set — falling back to http://localhost:5173 (dev only).');
  }
}

if (!process.env.PASSWORD_PEPPER || process.env.PASSWORD_PEPPER.length < 16) {
  if (IS_PROD) {
    console.error('FATAL: PASSWORD_PEPPER must be set to a ≥16-char secret in production. See server/utils/password.js.');
    process.exit(1);
  } else {
    console.warn('[boot] PASSWORD_PEPPER not set — writing new hashes as legacy v0 so prod rollout stays safe.');
  }
}

if (!process.env.JWT_SECRET || !process.env.JWT_REFRESH_SECRET) {
  console.error('FATAL: JWT_SECRET and JWT_REFRESH_SECRET must be set.');
  process.exit(1);
}
const authRoutes       = require('./routes/auth');
const userRoutes       = require('./routes/users');
const chatRoutes       = require('./routes/chats');
const messageRoutes    = require('./routes/messages');
const channelRoutes    = require('./routes/channels');
const reactionRoutes   = require('./routes/reactions');
const moderationRoutes = require('./routes/moderation');
const adminRoutes      = require('./routes/admin');
const fileRoutes       = require('./routes/files');
const searchRoutes     = require('./routes/search');
const languageRoutes   = require('./routes/language')
const pollRoutes       = require('./routes/polls');
const pushRoutes       = require('./routes/push');
const postsRoutes      = require('./routes/posts');
const commentsRoutes   = require('./routes/comments');
const folderRoutes     = require('./routes/folders');
const pinRoutes        = require('./routes/pins');
const linkPreviewRoutes = require('./routes/linkPreview');
const mediaRoutes      = require('./routes/media');
const abuseRoutes      = require('./routes/abuse');

const app = express();
const server = http.createServer(app);

// Allow a comma-separated list in CLIENT_URL so dev survives Vite bumping
// the port (5173 → 5174 when 5173 is taken) without editing .env.
const baseOrigins = (process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(',').map(s => s.trim()).filter(Boolean)
  : ['http://localhost:5173', 'http://localhost:5174']);

// Auto-expand each entry to its `www.` counterpart (and vice-versa).
// Production users land on whichever variant the link / browser address-
// bar / PWA shortcut happens to use — having only one in CLIENT_URL
// leaves the OTHER bouncing every preflight with the misleading
// "No 'Access-Control-Allow-Origin' header" message. localhost / IP
// entries are skipped (they don't have a www form, the URL parse below
// just won't add anything spurious).
const allowedOrigins = (() => {
  const out = new Set();
  for (const raw of baseOrigins) {
    out.add(raw);
    try {
      const u = new URL(raw);
      const isWww = u.hostname.startsWith('www.');
      const altHost = isWww ? u.hostname.slice(4) : 'www.' + u.hostname;
      const port = u.port ? `:${u.port}` : '';
      out.add(`${u.protocol}//${altHost}${port}`);
    } catch { /* malformed CLIENT_URL entry — skip the auto-expansion. */ }
  }
  return Array.from(out);
})();
console.log('[boot] CORS allowed origins:', allowedOrigins);

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

// ── Redis pub/sub adapter for multi-instance deployments ──────────────
//
// Wired only when REDIS_URL is set, so the dev workflow stays
// dependency-free (single-instance Node, no Redis required). When set,
// every server instance publishes/subscribes through the same Redis,
// making `io.to(room).emit(...)` reach sockets connected to ANY
// instance — without it, a chat broadcast issued on instance A only
// reaches users currently held on instance A's `chat_X` room, and
// users on instance B silently miss the event.
//
// We swallow errors here intentionally: a transient Redis connect
// failure must not crash the server. If the adapter never wires up,
// Socket.IO falls back to its in-process default — degraded behaviour
// (single-instance correctness) instead of total outage.
if (process.env.REDIS_URL) {
  (async () => {
    try {
      const { createAdapter } = require('@socket.io/redis-adapter');
      const { createClient }  = require('redis');
      const pubClient = createClient({ url: process.env.REDIS_URL });
      const subClient = pubClient.duplicate();
      pubClient.on('error', (err) => console.error('[redis-pub]', err.message));
      subClient.on('error', (err) => console.error('[redis-sub]', err.message));
      await Promise.all([pubClient.connect(), subClient.connect()]);
      io.adapter(createAdapter(pubClient, subClient));
      console.log('[boot] Socket.IO Redis adapter attached');
    } catch (err) {
      console.error('[boot] Redis adapter setup failed; falling back to in-memory adapter:', err.message);
    }
  })();
} else {
  console.log('[boot] REDIS_URL not set — Socket.IO running with in-memory adapter (single-instance only)');
}

// Store io on app for use in controllers
app.set('io', io);

// Removed: `app.use('/uploads', express.static(uploadsDir))`. Previously
// every uploaded file (avatars, message attachments, voice notes, video
// notes) was served by random filename without authorization. The
// filenames are pseudorandom (Math.random()-derived), but the URL is
// shared in the rendered HTML, browser history, Nginx access logs and
// referer headers — once leaked it remained valid forever, regardless
// of whether the recipient was still a member of the chat. Every legit
// reader path goes through the auth-checked endpoints instead:
//
//   • /api/files/:filename            (controllers/fileController.js
//                                      serveFile) — auth + chat /
//                                      channel membership check.
//   • /api/files/public/:filename     (servePublicPhoto) — open access
//                                      restricted by regex to the
//                                      `photo_*` naming scheme used
//                                      for avatars / chat photos /
//                                      channel photos.
//
// The frontend has been routing through these endpoints already
// (useFileBlob, downloadFile, VideoNotePlayer, resolveAvatarUrl).
// Removing the public serve closes the bypass without breaking any
// known client code path.

// Trust the first proxy hop (Nginx, load balancer, etc.) so req.ip resolves
// to the real client address instead of the proxy's address.
// Required for correct IP-based rate limiting behind a reverse proxy.
// Set to the number of proxy hops in front of the server, or true if using
// a trusted cloud provider (Heroku, Railway, Render, etc.).
app.set('trust proxy', 1);

// Middleware
// Security headers run FIRST so every response (including 4xx from
// downstream middleware) gets CSP / HSTS / X-Frame-Options / nosniff.
app.use(securityHeaders());

// Structured request logging — every request gets a UUID, method, URL,
// status, and response time, in JSON suitable for log aggregators.
// Auth and noisy health-check paths are quieted to keep info-level
// volume manageable; debug-level still records them when needed.
const pinoHttp = require('pino-http');
app.use(pinoHttp({
  logger,
  customLogLevel(req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400)        return 'warn';
    if (req.url === '/api/health')    return 'debug';
    return 'info';
  },
  // serializers shape what shows up in the log line — strip extras.
  serializers: {
    req(req) {
      return { id: req.id, method: req.method, url: req.url, remoteAddress: req.remoteAddress };
    },
    res(res) {
      return { statusCode: res.statusCode };
    },
  },
}));

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
}));
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Routes
app.use('/api/auth',        authRoutes);
app.use('/api/users',       userRoutes);
app.use('/api/chats',       chatRoutes);
app.use('/api/messages',    messageRoutes);
app.use('/api/channels',    channelRoutes);
app.use('/api/reactions',   reactionRoutes);
app.use('/api/moderation',  moderationRoutes);
app.use('/api/admin',       adminRoutes);
app.use('/api/files',       fileRoutes);
app.use('/api/search',      searchRoutes);
app.use('/api/detect-language', languageRoutes);
app.use('/api/polls',          pollRoutes);
app.use('/api/push',           pushRoutes);
app.use('/api/posts',          postsRoutes);
app.use('/api/comments',       commentsRoutes);
app.use('/api/folders',        folderRoutes);
app.use('/api/pins',           pinRoutes);
app.use('/api/link-preview',   linkPreviewRoutes);
app.use('/api/media',          mediaRoutes);
app.use('/api/abuse',          abuseRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ success: true, data: { status: 'ok' } });
});

// Operational metrics. Admin-only because the snapshot exposes per-
// process detail (online user count, push counters, memory) that's
// useful to operators but isn't anybody else's business. Auth +
// role check are inline so this endpoint stays cheap and never hits
// the request-logger's 'info' lane (it's pulled by health probes).
const authMiddlewareForMetrics = require('./middleware/authMiddleware');
app.get('/api/metrics', authMiddlewareForMetrics, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT role FROM users WHERE id = $1', [req.user.id]);
    if (!rows.length || rows[0].role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Admin only' });
    }
    return res.json({ success: true, data: metrics.snapshot(app) });
  } catch (err) {
    req.log?.error({ err }, 'metrics snapshot failed');
    return res.status(500).json({ success: false, error: 'Server error' });
  }
});

// Track online users: userId → Set of socket IDs (supports multi-device/multi-tab)
const onlineUsers = new Map();
// Expose on the Express app so HTTP controllers can check who's connected
// (used by the push pipeline to suppress duplicate notifications when the
// recipient is already watching the chat in real time).
app.set('onlineUsers', onlineUsers);

// Socket.io
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('Authentication error'));

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    socket.user = decoded;
    next();
  } catch (err) {
    const authErr = new Error('Authentication error');
    // Attach a machine-readable code so the client can distinguish an expired
    // token (recoverable via refresh) from any other auth failure.
    if (err.name === 'TokenExpiredError') {
      authErr.data = { code: 'TOKEN_EXPIRED' };
    }
    next(authErr);
  }
});

io.on('connection', (socket) => {
  const userId = socket.user.id;

  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  const wasOffline = onlineUsers.get(userId).size === 0;
  onlineUsers.get(userId).add(socket.id);
  socket.join(`user_${userId}`);

  // Send current online list to the newly connected client
  socket.emit('online_users', { userIds: [...onlineUsers.keys()] });

  // Broadcast user online only if this is their first connection
  if (wasOffline) {
    socket.broadcast.emit('user_online', { userId });
  }

  socket.on('join_chat', ({ chatId }) => {
    socket.join(`chat_${chatId}`);
  });

  socket.on('leave_chat', ({ chatId }) => {
    socket.leave(`chat_${chatId}`);
  });

  // Note: there is intentionally no `send_message` socket handler.
  // Messages are persisted via the REST API (POST /api/messages, see
  // controllers/messageController.js), which authorizes membership,
  // validates content, runs spam/rate checks, and emits `new_message`
  // through io to the appropriate room. Accepting a socket-direct send
  // would bypass all of that and let any authenticated client fabricate
  // unpersisted messages into any chat room they could name.

  socket.on('typing', ({ chatId }) => {
    socket.to(`chat_${chatId}`).emit('typing', { chatId, userId });
  });

  socket.on('stop_typing', ({ chatId }) => {
    socket.to(`chat_${chatId}`).emit('stop_typing', { chatId, userId });
  });

  socket.on('join_channel', ({ channelId }) => {
    socket.join(`channel_${channelId}`);
  });

  socket.on('leave_channel', ({ channelId }) => {
    socket.leave(`channel_${channelId}`);
  });

  socket.on('join_channel_chat', ({ channelId }) => {
    socket.join(`channel_chat_${channelId}`);
  });

  socket.on('leave_channel_chat', ({ channelId }) => {
    socket.leave(`channel_chat_${channelId}`);
  });

  socket.on('message_read', async ({ chatId }) => {
    try {
      // Advance the per-user read watermark — works for all chat types
      await pool.query(
        `UPDATE chat_members SET last_read_at = NOW()
         WHERE chat_id = $1 AND user_id = $2`,
        [chatId, userId]
      );

      // Clear the badge on all of the reader's sessions immediately
      io.to(`user_${userId}`).emit('messages_marked_as_read', { chatId });

      // DMs only: also flip is_read on individual messages so the sender
      // sees double-tick read receipts on their message bubbles
      const { rows: chatRows } = await pool.query(
        'SELECT is_dm FROM chats WHERE id = $1', [chatId]
      );
      if (chatRows.length && chatRows[0].is_dm) {
        const { rows: updated } = await pool.query(
          `UPDATE messages
           SET is_read = TRUE, read_at = NOW()
           WHERE chat_id = $1 AND sender_id != $2 AND is_read = FALSE
           RETURNING sender_id`,
          [chatId, userId]
        );
        const senderIds = [...new Set(updated.map(r => r.sender_id))];
        for (const sid of senderIds) {
          io.to(`user_${sid}`).emit('messages_marked_as_read', { chatId });
        }
      }
    } catch (err) {
      console.error('message_read error:', err);
    }
  });

  socket.on('disconnect', () => {
    const sockets = onlineUsers.get(userId);
    if (sockets) {
      sockets.delete(socket.id);
      if (sockets.size === 0) {
        onlineUsers.delete(userId);
        socket.broadcast.emit('user_offline', { userId });
        pool.query('UPDATE users SET last_seen = NOW() WHERE id = $1', [userId]).catch(() => {});
      }
    }
  });
});

// ── /qr namespace ───────────────────────────────────────────────────────────
// Unauthenticated channel used ONLY for the desktop side of the QR login
// flow. The socket authenticates with the short-lived qr_token instead of
// a JWT. Each client joins exactly one room (qr_<token>) and listens for
// qr_approved / qr_rejected events emitted by qrAuthController.
const qrNamespace = io.of('/qr');
qrNamespace.use(async (socket, next) => {
  const token = socket.handshake.auth?.qrToken;
  if (!token || typeof token !== 'string') return next(new Error('QR token required'));
  try {
    const { rows } = await pool.query(
      'SELECT status, expires_at FROM qr_login_requests WHERE token = $1',
      [token]
    );
    if (!rows.length)                                  return next(new Error('Unknown QR token'));
    if (new Date(rows[0].expires_at) < new Date())     return next(new Error('QR token expired'));
    if (['consumed', 'rejected'].includes(rows[0].status)) return next(new Error('QR token closed'));
    socket.qrToken = token;
    next();
  } catch (err) {
    console.error('/qr handshake error:', err);
    next(new Error('Server error'));
  }
});
qrNamespace.on('connection', (socket) => {
  socket.join(`qr_${socket.qrToken}`);
  // Client-initiated rejection (e.g. user navigated away before scanning).
  // Controlled endpoint-level rejection happens through POST /qr/reject.
  socket.on('disconnect', () => { /* nothing to clean — rooms auto-leave */ });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`MAX server running on http://localhost:${PORT}`);
  startCleanupJob();
  // Scheduled-messages worker — promotes queued rows into live messages
  // once their scheduled_for passes. Runs every 30s in-process.
  startScheduledDispatcher(io, pool);
});
