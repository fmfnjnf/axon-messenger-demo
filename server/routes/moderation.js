const express = require('express');
const router  = express.Router();

const authMiddleware  = require('../middleware/authMiddleware');
const { requireModerator } = require('../middleware/roleMiddleware');

const {
  createReport,
  getReports,
  reviewReport,
  muteUser,
  unmuteUser,
  moderateMessage,
  moderatePost,
  hashAsBad,
} = require('../controllers/moderationController');

// ── Reports (any authenticated user can file) ────────────────────────────────
router.post('/reports', authMiddleware, createReport);

// ── Moderator + admin only ───────────────────────────────────────────────────
router.get('/reports',           authMiddleware, requireModerator, getReports);
router.put('/reports/:id',       authMiddleware, requireModerator, reviewReport);

router.post('/users/:id/mute',   authMiddleware, requireModerator, muteUser);
router.delete('/users/:id/mute', authMiddleware, requireModerator, unmuteUser);

router.delete('/messages/:id',   authMiddleware, requireModerator, moderateMessage);
router.delete('/posts/:id',      authMiddleware, requireModerator, moderatePost);

router.post('/hash-as-bad',      authMiddleware, requireModerator, hashAsBad);

module.exports = router;
