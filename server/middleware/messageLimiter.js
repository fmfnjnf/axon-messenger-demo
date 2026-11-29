const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

/**
 * Per-user message rate limiter — 30 messages per 60 seconds.
 *
 * Keyed on user ID rather than IP so:
 *   - Multiple users behind the same NAT/proxy aren't pooled together.
 *   - A spamming account can't work around limits by switching IPs.
 *
 * Fallback to ipKeyGenerator (never raw req.ip) to satisfy express-rate-limit
 * v7+ IPv6 safety requirements — bare IPv6 strings from req.ip will throw
 * ERR_ERL_KEY_GEN_IPV6. ipKeyGenerator wraps the address with brackets when
 * needed and is always accepted.
 *
 * Must be placed after authMiddleware so req.user is populated.
 * The IP fallback should not be reached in normal operation.
 */
const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: (req) => {
    if (req.user?.id) return `user_${req.user.id}`;
    return ipKeyGenerator(req);
  },
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many messages. Please slow down.',
  },
});

module.exports = { messageLimiter };
