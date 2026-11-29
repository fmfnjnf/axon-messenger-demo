const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const authMiddleware = require('../middleware/authMiddleware');
const {
  createChannel, getMyChannels, searchChannels, getChannel,
  subscribe, unsubscribe, createPost, getPosts, getPost, deletePost, editPost,
  deleteChannel, muteChannel, getChannelMedia,
} = require('../controllers/channelController');
const { createChannelVideoNote } = require('../controllers/videoNoteController');
const { createChannelVoice }     = require('../controllers/voiceController');
const {
  getChatInfo, getChatMessages, sendChatMessage, searchChatMessages,
  sendChannelChatVoice, sendChannelChatVideoNote,
  editChatMessage,
} = require('../controllers/channelChatController');
const {
  setModeratorRole, kickFromChannelChat, removeFromChannel,
  muteInChannelChat, moderatorDeleteMessage, getChatMembersWithRoles,
} = require('../controllers/channelChatModerationController');
const {
  pinPost, unpinPost, getPinnedPosts, unpinAllPosts,
  pinChannelChatMessage, unpinChannelChatMessage, getPinnedChannelChatMessages, unpinAllChannelChatMessages,
} = require('../controllers/pinController');
const {
  updateChannel,
  listSubscribers,
  banUser, unbanUser, listBanned,
  listModerators, addModerator, removeModerator,
  generateInviteToken, revokeInviteToken, joinByInviteToken,
  getChannelStats,
} = require('../controllers/channelSettingsController');

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `post_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  },
});

router.post('/',                          authMiddleware, createChannel);
router.get('/my',                         authMiddleware, getMyChannels);
router.get('/search',                     authMiddleware, searchChannels);
// Invite-link join — must come BEFORE the `/:id` catch-all so "invite" isn't
// interpreted as a channel id.
router.post('/invite/:token/join',        authMiddleware, joinByInviteToken);
router.get('/:id',                        authMiddleware, getChannel);
router.patch('/:id',                      authMiddleware, updateChannel);
// Settings endpoints — all owner/moderator guarded inside the controller.
router.get('/:id/subscribers',            authMiddleware, listSubscribers);
router.get('/:id/moderators',             authMiddleware, listModerators);
router.post('/:id/moderators/:userId',    authMiddleware, addModerator);
router.delete('/:id/moderators/:userId',  authMiddleware, removeModerator);
router.get('/:id/bans',                   authMiddleware, listBanned);
router.post('/:id/ban/:userId',           authMiddleware, banUser);
router.delete('/:id/ban/:userId',         authMiddleware, unbanUser);
router.post('/:id/invite',                authMiddleware, generateInviteToken);
router.delete('/:id/invite',              authMiddleware, revokeInviteToken);
router.get('/:id/stats',                  authMiddleware, getChannelStats);
router.get('/:id/media',                  authMiddleware, getChannelMedia);
router.post('/:id/subscribe',             authMiddleware, subscribe);
router.delete('/:id/unsubscribe',         authMiddleware, unsubscribe);
router.post('/:id/posts',                 authMiddleware, upload.single('image'), createPost);
router.get('/:id/posts',                  authMiddleware, getPosts);
router.get('/:channelId/posts/:postId',   authMiddleware, getPost);
router.delete('/:channelId/posts/:postId',authMiddleware, deletePost);
router.patch('/:channelId/posts/:postId', authMiddleware, editPost);
router.delete('/:id',                     authMiddleware, deleteChannel);
router.post('/:id/mute',                  authMiddleware, muteChannel);

// ── Channel posts — pin ───────────────────────────────────────────────────────
router.post(  '/:channelId/posts/:postId/pin', authMiddleware, pinPost);
router.delete('/:channelId/posts/:postId/pin', authMiddleware, unpinPost);
router.delete('/:channelId/pinned-posts',       authMiddleware, unpinAllPosts);
router.get(   '/:channelId/pinned-posts',       authMiddleware, getPinnedPosts);

// ── Channel chat ──────────────────────────────────────────────────────────────
router.get( '/:channelId/chat',                               authMiddleware, getChatInfo);
router.get( '/:channelId/chat/messages',                      authMiddleware, getChatMessages);
router.get( '/:channelId/chat/messages/search',               authMiddleware, searchChatMessages);
router.post('/:channelId/chat/messages',                      authMiddleware, sendChatMessage);
router.get( '/:channelId/chat/members',                       authMiddleware, getChatMembersWithRoles);
router.patch('/:channelId/chat/members/:userId/role',         authMiddleware, setModeratorRole);
router.delete('/:channelId/chat/members/:userId',             authMiddleware, kickFromChannelChat);
router.delete('/:channelId/subscribers/:userId',              authMiddleware, removeFromChannel);
router.patch('/:channelId/chat/members/:userId/mute',         authMiddleware, muteInChannelChat);
router.patch( '/:channelId/chat/messages/:messageId',         authMiddleware, editChatMessage);
router.delete('/:channelId/chat/messages/:messageId',         authMiddleware, moderatorDeleteMessage);
router.post(  '/:channelId/chat/messages/:messageId/pin',     authMiddleware, pinChannelChatMessage);
router.delete('/:channelId/chat/messages/:messageId/pin',     authMiddleware, unpinChannelChatMessage);
router.delete('/:channelId/chat/pins',                        authMiddleware, unpinAllChannelChatMessages);
router.get(   '/:channelId/chat/pinned',                      authMiddleware, getPinnedChannelChatMessages);

// ── Video-note upload for channels ───────────────────────────────────────────
// Pick extension from the uploaded MIME — iOS records MP4, Chromium records
// WebM. Saving everything as .webm broke playback in Safari because
// res.sendFile() derives Content-Type from the extension.
function pickVideoExt(file) {
  const mime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
  if (mime === 'video/mp4'  || mime === 'video/quicktime') return '.mp4';
  if (mime === 'video/webm') return '.webm';
  const origExt = path.extname(file.originalname || '').toLowerCase();
  if (origExt === '.mp4' || origExt === '.mov') return '.mp4';
  if (origExt === '.webm') return '.webm';
  return '.webm';
}

const videoNoteStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads', 'video_notes')),
  filename:    (req, file, cb) => cb(null, `vidnote_${Date.now()}_${Math.random().toString(36).slice(2)}${pickVideoExt(file)}`),
});
const videoNoteUpload = multer({
  storage: videoNoteStorage,
  // Kept in lockstep with messages.js videoNoteUpload + videoNoteController
  // MAX_SIZE_BYTES. See messages.js for the rationale on 100 MB (raw upload
  // cap — post-transcode files are always ~5 MB).
  limits:  { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    console.log('Attempting to upload file:', file.mimetype, '| field:', file.fieldname);
    cb(null, true); // dedicated endpoint — field name is the guard
  },
});

function videoNoteMiddleware(req, res, next) {
  videoNoteUpload.single('video_note')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, error: err.message });
    next();
  });
}

// ── Voice upload for channel chats ───────────────────────────────────────────
const voiceStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename:    (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.webm';
    cb(null, `voice_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`);
  },
});
const voiceUpload = multer({
  storage: voiceStorage,
  limits:  { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const base = (file.mimetype || '').split(';')[0].trim();
    if (base.startsWith('audio/')) cb(null, true);
    else cb(new Error('Only audio files are allowed'));
  },
});
function voiceMiddleware(req, res, next) {
  voiceUpload.single('voice')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, error: err.message });
    next();
  });
}

// Mount BEFORE /:id/video-note so the /:channelId/chat/* specific paths match first
router.post('/:channelId/chat/voice',      authMiddleware, voiceMiddleware,     sendChannelChatVoice);
router.post('/:channelId/chat/video-note', authMiddleware, videoNoteMiddleware, sendChannelChatVideoNote);

router.post('/:id/video-note', authMiddleware, videoNoteMiddleware, createChannelVideoNote);
router.post('/:id/voice',      authMiddleware, voiceMiddleware,     createChannelVoice);

module.exports = router;
