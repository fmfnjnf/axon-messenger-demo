const rateLimit = require('express-rate-limit');

// 5 reset emails per 12 hours per IP.
// Prevents someone from spamming the email endpoint — each request
// triggers a DB write and an outgoing email, both of which are expensive.
const forgotPasswordLimiter = rateLimit({
  windowMs: 12 * 60 * 60 * 1000, // 12 hours
  max: 5,
  standardHeaders: true,  // sends RateLimit-* headers so clients can read them
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Please try again in 12 hours.' },
});

// 10 verify attempts per 15 minutes per IP.
// Secondary layer on top of the per-code attempt counter in the DB.
// Stops distributed guessing where each request comes from a new code
// but the same machine.
const verifyCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please try again later.' },
});

// 5 login attempts per 15 minutes per IP — brute-force protection.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many login attempts. Please try again in 15 minutes.' },
});

// 10 registration attempts per 15 minutes per IP — prevents account flooding.
// Covers the initial /register call which now also sends an email; the
// per-IP cap stops a flood that would burn the Gmail quota.
const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many registration attempts. Please try again in 15 minutes.' },
});

// 10 verify-registration attempts per 15 minutes per IP.
// Secondary layer on top of the per-row attempt counter in
// pending_registrations.attempts. Stops distributed guessing where each
// request fishes against a different pending row but comes from one machine.
const verifyRegistrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please try again later.' },
});

// 5 resend-code requests per hour per IP. Each resend triggers an
// outgoing email and a DB write, both expensive — and unlike /register
// it skips the "did the candidate type a name + password again" friction,
// so a tighter cap is appropriate.
const resendRegistrationCodeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many resend requests. Please try again in an hour.' },
});

// 5 change-password attempts per 15 minutes per IP — brute-force protection.
const changePasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please try again in 15 minutes.' },
});

// 20 QR generations per 10 min per IP. Each generation is cheap but a
// flood would fill the qr_login_requests table with garbage. Plenty for
// legit desktops that may regenerate after a 2-min expiry.
const qrGenerateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many QR codes generated. Please wait.' },
});

// 5 confirm attempts per 15 min per IP — brute-force protection on the
// password check that gates QR approval.
const qrConfirmLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please try again in 15 minutes.' },
});

module.exports = {
  forgotPasswordLimiter,
  verifyCodeLimiter,
  loginLimiter,
  registerLimiter,
  verifyRegistrationLimiter,
  resendRegistrationCodeLimiter,
  changePasswordLimiter,
  qrGenerateLimiter,
  qrConfirmLimiter,
};
