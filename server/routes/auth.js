const express = require('express');
const router = express.Router();
const {
  register,
  verifyRegistration,
  resendRegistrationCode,
  login,
  refreshToken,
  logout,
  forgotPassword,
  verifyCode,
  resetPassword,
} = require('../controllers/authController');
const { getSessions, deleteSession, deleteAllOtherSessions } = require('../controllers/sessionController');
const { generate: qrGenerate, scan: qrScan, confirm: qrConfirm, claim: qrClaim, reject: qrReject } = require('../controllers/qrAuthController');
const authMiddleware = require('../middleware/authMiddleware');
const {
  forgotPasswordLimiter,
  verifyCodeLimiter,
  loginLimiter,
  registerLimiter,
  verifyRegistrationLimiter,
  resendRegistrationCodeLimiter,
  qrGenerateLimiter,
  qrConfirmLimiter,
} = require('../middleware/rateLimiter');
const { validateBody } = require('../middleware/validate');
const {
  loginSchema,
  registerSchema,
  forgotPasswordSchema,
  verifyCodeSchema,
  resetPasswordSchema,
  verifyRegistrationSchema,
  resendRegistrationCodeSchema,
} = require('../schemas/authSchemas');

// Zod runs BEFORE the controller: trims + lowercases + enforces shape,
// so controllers can drop their manual `if (!field)` boilerplate and
// trust req.body. Rate limiters stay first to block floods of bad JSON.
router.post('/register',                  registerLimiter,                 validateBody(registerSchema),                 register);
router.post('/verify-registration',       verifyRegistrationLimiter,       validateBody(verifyRegistrationSchema),       verifyRegistration);
router.post('/resend-registration-code',  resendRegistrationCodeLimiter,   validateBody(resendRegistrationCodeSchema),   resendRegistrationCode);
router.post('/login',                     loginLimiter,                    validateBody(loginSchema),                    login);
router.post('/refresh',                                                                                                  refreshToken);
router.post('/logout',                                                                                                   logout);
router.post('/forgot-password',           forgotPasswordLimiter,           validateBody(forgotPasswordSchema),           forgotPassword);
router.post('/verify-code',               verifyCodeLimiter,               validateBody(verifyCodeSchema),               verifyCode);
router.post('/reset-password',                                             validateBody(resetPasswordSchema),            resetPassword);

// Sessions / Devices — /all-others must come BEFORE /:id so the parametric
// route doesn't swallow the literal path.
router.get('/sessions',                authMiddleware, getSessions);
router.delete('/sessions/all-others',  authMiddleware, deleteAllOtherSessions);
router.delete('/sessions/:id',         authMiddleware, deleteSession);

// QR-code login — generate + claim are unauthenticated (desktop doesn't
// have a JWT yet); scan/confirm/reject are mobile-only (JWT required).
router.post('/qr/generate',            qrGenerateLimiter, qrGenerate);
router.post('/qr/scan',                authMiddleware, qrScan);
router.post('/qr/confirm',             authMiddleware, qrConfirmLimiter, qrConfirm);
router.post('/qr/reject',              authMiddleware, qrReject);
router.post('/qr/claim',               qrClaim);

module.exports = router;
