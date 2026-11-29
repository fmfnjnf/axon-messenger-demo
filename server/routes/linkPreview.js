const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const { getLinkPreview } = require('../controllers/linkPreviewController');

// Previews hit remote servers; rate-limit per user to keep a misbehaving
// client (or a crawler-like UI bug) from DoSing the outbound pipe or
// getting us IP-banned by popular sites. 60/min is plenty for normal
// chat scrolling — at ~1 preview per message, that's 60 unique URLs/min.
//
// authMiddleware always runs first, so req.user.id is the common path.
// ipKeyGenerator is the defence-in-depth fallback express-rate-limit v8
// demands for IPv6 safety — raw req.ip would trip ERR_ERL_KEY_GEN_IPV6.
const previewLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit:    60,
  standardHeaders: true,
  legacyHeaders:   false,
  keyGenerator: (req) => req.user?.id
    ? `linkpreview:user:${req.user.id}`
    : `linkpreview:ip:${ipKeyGenerator(req)}`,
  // Server cache coalesces repeat URLs before this fires, so the limit
  // really only bites on variety, not re-views.
});

router.get('/', authMiddleware, previewLimiter, getLinkPreview);

module.exports = router;
