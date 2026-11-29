const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const {
  getChats,
  createChat,
  getChatById,
  updateChat,
  addMember,
  leaveChat,
  deleteChat,
  getSavedMessages,
  startDm,
  getBlockStatus,
  getChatMedia,
  clearChatHistory,
} = require('../controllers/chatController');
// Chat pins moved to /api/pins/* (see routes/pins.js + migration 032).
// The old chat-only endpoints are gone; the client switched to the
// polymorphic `apiPinItem('chat'|'channel', id)` API.
const {
  getChatMembers,
  kickMember,
  updateMemberRole,
  toggleChatMute,
  muteChat,
} = require('../controllers/chatMembersController');

router.get('/saved',          authMiddleware, getSavedMessages);
router.post('/dm/:userId',    authMiddleware, startDm);
router.get('/',               authMiddleware, getChats);
router.post('/',              authMiddleware, createChat);
router.get('/:id',            authMiddleware, getChatById);
router.put('/:id',            authMiddleware, updateChat);
router.post('/:id/members',   authMiddleware, addMember);
router.delete('/:id/leave',   authMiddleware, leaveChat);
router.delete('/:id/delete',  authMiddleware, deleteChat);

router.get('/:id/block-status',               authMiddleware, getBlockStatus);
router.get('/:id/media',                      authMiddleware, getChatMedia);
router.delete('/:id/history',                 authMiddleware, clearChatHistory);

// ── Member management ────────────────────────────────────────────────────────
router.get('/:id/members',                    authMiddleware, getChatMembers);
router.delete('/:id/members/:userId',         authMiddleware, kickMember);
router.patch('/:id/members/:userId/role',     authMiddleware, updateMemberRole);
router.patch('/:id/members/:userId/mute',     authMiddleware, toggleChatMute);
router.post('/:id/mute',                      authMiddleware, muteChat);

module.exports = router;
