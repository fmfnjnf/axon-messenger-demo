const express   = require('express');
const rateLimit = require('express-rate-limit');
const { submitAbuseReport } = require('../controllers/abuseController');

const router = express.Router();

// Public endpoint — rate-limited per IP. The numbers err on the
// generous side because legitimate spikes (a journalist coordinating
// a takedown campaign, a regulator running a sweep) can plausibly
// hit double-digit submissions in a short window. The bucket is wide
// enough not to block them but narrow enough that a script-driven
// abuser is shut out within minutes.
const abuseLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  max:      30,
  standardHeaders: true,
  legacyHeaders:   false,
  message: {
    success: false,
    error: 'Too many abuse reports from this address. Try again later or email abuse@axon.example.test directly.',
  },
});

router.post('/', abuseLimiter, submitAbuseReport);

module.exports = router;
