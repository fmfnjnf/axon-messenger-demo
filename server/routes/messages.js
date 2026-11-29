const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const authMiddleware                = require('../middleware/authMiddleware');
const { checkBanned, checkBlocked } = require('../middleware/blockMiddleware');
const { checkMuted }                = require('../middleware/muteMiddleware');
const { spamDetector }              = require('../middleware/spamDetector');
const { messageLimiter }            = require('../middleware/messageLimiter');
const { getMessages, getActiveDays, sendMessage, deleteMessage, forwardMessages, searchChatMessages, editMessage } = require('../controllers/messageController');
const { pinMessage, unpinMessage, getPinnedMessages, unpinAllMessages } = require('../controllers/pinController');
const { sendVoiceMessage } = require('../controllers/voiceController');
const { sendVideoNote } = require('../controllers/videoNoteController');
const {
  createScheduledMessage,
  listScheduledMessages,
  deleteScheduledMessage,
} = require('../controllers/scheduledMessageController');
const { verifyFileSignature } = require('../middleware/fileSignature');
const { makeBlacklistFilter } = require('../utils/fileBlacklist');

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename: (req, file, cb) => {
    // Regenerated filename strips the user-supplied original so path-
    // traversal (`../foo.jpg`) is impossible by construction. The
    // original name is stored separately in messages.file_name for
    // display + download-as-<original>.
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `msg_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`);
  },
});
// Unified attachment multer: accepts any non-blacklisted file up to
// 100 MB. sendMessage enforces the 15 MB image-specific cap AFTER the
// upload lands (multer can't impose per-category limits itself).
//
// Blacklist rejects executable / scriptable extensions cheaply BEFORE
// the bytes hit disk — defense-in-depth paired with the magic-byte
// verifier that runs post-write.
const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: makeBlacklistFilter((req, file, cb) => {
    // No MIME whitelist at this layer — let verifyFileSignature('any')
    // downstream decide whether the bytes are an image / document /
    // media we know how to render. This keeps us from rejecting
    // future-added types just because multer's fileFilter got stale.
    cb(null, true);
  }),
});

// ── Voice upload — separate multer instance ─────────────────────────────────
const voiceStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename:    (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.webm';
    cb(null, `voice_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`);
  },
});
const voiceUpload = multer({
  storage: voiceStorage,
  limits:  { fileSize: 8 * 1024 * 1024 },          // 8 MB max
  fileFilter: (req, file, cb) => {
    const base = (file.mimetype || '').split(';')[0].trim();
    if (base.startsWith('audio/')) cb(null, true);
    else cb(new Error('Only audio files are allowed'));
  },
});

// ── Video-note upload ────────────────────────────────────────────────────────
// Derive extension from the incoming MIME type or original filename so Safari
// (which records MP4) and Chromium (which records WebM) both get a correctly
// labelled file on disk. res.sendFile() later sets Content-Type from the
// extension — a mismatch here breaks iOS playback outright.
function pickVideoExt(file) {
  const mime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
  if (mime === 'video/mp4'  || mime === 'video/quicktime') return '.mp4';
  if (mime === 'video/webm') return '.webm';
  const origExt = path.extname(file.originalname || '').toLowerCase();
  if (origExt === '.mp4' || origExt === '.mov') return '.mp4';
  if (origExt === '.webm') return '.webm';
  return '.webm'; // conservative default — matches historical behaviour
}

const videoNoteStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads', 'video_notes')),
  filename:    (req, file, cb) => cb(null, `vidnote_${Date.now()}_${Math.random().toString(36).slice(2)}${pickVideoExt(file)}`),
});
const videoNoteUpload = multer({
  storage: videoNoteStorage,
  // 100 MB matches videoNoteController.MAX_SIZE_BYTES — this is the RAW
  // upload cap before transcodeVideoNote normalizes the blob to a ~5 MB
  // MP4. iOS Safari ignores videoBitsPerSecond and regularly emits 50+ MB
  // for a 60s recording; the old 25 MB cap was rejecting those before the
  // client_max_body_size fix and before we had server-side transcoding.
  limits:  { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    console.log('Attempting to upload file:', file.mimetype, '| field:', file.fieldname);
    cb(null, true); // dedicated endpoint — field name is the guard
  },
});

// Wrap multer so MIME/size errors return JSON instead of ERR_CONNECTION_RESET
function videoNoteMiddleware(req, res, next) {
  videoNoteUpload.single('video_note')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, error: err.message });
    next();
  });
}

// Scheduled messages — DECLARED ABOVE /:chatId routes so the literal
// path wins the Express match before the param catch-all.
router.get('/scheduled',                         authMiddleware, listScheduledMessages);
router.post('/scheduled',                        authMiddleware, checkBanned, upload.single('image'), verifyFileSignature('image'), createScheduledMessage);
router.delete('/scheduled/:id',                  authMiddleware, deleteScheduledMessage);

router.get('/:chatId/search',                    authMiddleware, searchChatMessages);
router.get('/:chatId/pinned',                    authMiddleware, getPinnedMessages);
router.get('/:chatId/active-days',               authMiddleware, getActiveDays);
router.get('/:chatId',                           authMiddleware, getMessages);
// Unified attachment field 'image' (legacy name retained — client
// sends everything under this key). Multer limit is 100 MB; the 15 MB
// image-specific cap is enforced inside sendMessage once we know the
// sniffed MIME. verifyFileSignature('any') pairs with the blacklist
// filter for belt-and-suspenders shape verification.
router.post('/',                                 authMiddleware, checkBanned, checkMuted, checkBlocked, messageLimiter, spamDetector, upload.single('image'),      verifyFileSignature('any'),   sendMessage);
router.post('/voice',                            authMiddleware, voiceUpload.single('voice'),                                                                      verifyFileSignature('audio'), checkBanned, checkMuted, checkBlocked, messageLimiter, spamDetector, sendVoiceMessage);
router.post('/video-note',                       authMiddleware, videoNoteMiddleware,                                                                              verifyFileSignature('video'), checkBanned, checkMuted, checkBlocked, messageLimiter, sendVideoNote);
router.post('/forward',                          authMiddleware, checkBanned, checkMuted, forwardMessages);
router.patch('/:messageId',                      authMiddleware, editMessage);
router.delete('/:id',                            authMiddleware, deleteMessage);
router.post('/:chatId/pin/:messageId',           authMiddleware, pinMessage);
router.delete('/:chatId/pins',                   authMiddleware, unpinAllMessages);
router.delete('/:chatId/pin/:messageId',         authMiddleware, unpinMessage);

module.exports = router;
