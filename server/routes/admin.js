const express = require('express');
const router  = express.Router();

const authMiddleware       = require('../middleware/authMiddleware');
const { requireAdmin }     = require('../middleware/roleMiddleware');

const {
  listUsers,
  setUserRole,
  banUser,
  unbanUser,
  getStats,
  getVideoTranscoderStats,
} = require('../controllers/adminController');

// All admin routes require JWT + admin role (DB-verified on each request)
router.use(authMiddleware, requireAdmin);

router.get('/stats',                    getStats);
router.get('/video-transcoder/stats',   getVideoTranscoderStats);
router.get('/users',                    listUsers);
router.put('/users/:id/role',           setUserRole);
router.post('/users/:id/ban',           banUser);
router.delete('/users/:id/ban',         unbanUser);

module.exports = router;
