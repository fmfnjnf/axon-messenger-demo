const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const authMiddleware = require('../middleware/authMiddleware');
const { changePasswordLimiter } = require('../middleware/rateLimiter');
const {
  getMe, updateMe, searchUsers, setUsername, deleteUsername,
  blockUser, unblockUser, getBlockedUsers, getUserProfile, changePassword,
} = require('../controllers/userController');

const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many search requests, please slow down.' },
});

router.get('/me',                authMiddleware, getMe);
router.put('/me',                authMiddleware, updateMe);
router.get('/search',            authMiddleware, searchLimiter, searchUsers);
router.post('/change-password',  authMiddleware, changePasswordLimiter, changePassword);
router.post('/username',         authMiddleware, setUsername);
router.delete('/username',       authMiddleware, deleteUsername);
router.get('/blocked',           authMiddleware, getBlockedUsers);
router.post('/block/:userId',    authMiddleware, blockUser);
router.delete('/block/:userId',  authMiddleware, unblockUser);
router.get('/:id/profile',       authMiddleware, getUserProfile);

module.exports = router;
