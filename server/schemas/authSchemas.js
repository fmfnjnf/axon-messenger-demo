// Zod schemas for /api/auth/* endpoints.
//
// These mirror the shape the controllers already expect. The goal is
// not to change the API surface but to replace the scattered manual
// `if (!field || field.length > N)` checks in authController with one
// declarative validation pass that runs BEFORE the controller.

const { z } = require('zod');

// Email: trim + shape + length only. We intentionally DO NOT lowercase
// because the existing users table stores whatever case was typed at
// registration and controllers compare with `WHERE email = $1` — a
// blanket lowercase here would lock out users whose stored email has
// any uppercase letters. Normalizing properly needs a DB migration.
const email = z.string()
  .trim()
  .email('Invalid email address')
  .max(255, 'Email too long');

// Password inputs are NOT trimmed on purpose — leading/trailing whitespace
// is part of the secret. Upper bound of 200 prevents DoS via mega-passwords.
const password = z.string()
  .min(1, 'Password is required')
  .max(200, 'Password too long');

// Strong new-password rules for register / reset / change flows.
const strongPassword = z.string()
  .min(8,   'Password must be at least 8 characters')
  .max(200, 'Password too long');

const fullName = z.string()
  .trim()
  .min(1,   'Name is required')
  .max(255, 'Name too long');

const username = z.string()
  .trim()
  .regex(/^[a-z0-9_]{3,32}$/, 'Username: 3–32 chars, lowercase letters / digits / underscore');

// 6-digit numeric codes issued for password-reset email verification
// AND email-verified registration. Shape is the same; we keep one
// regex so generateVerificationCode() and the schemas can't drift apart.
const resetCode = z.string()
  .regex(/^[0-9]{6}$/, 'Code must be 6 digits');

const loginSchema = z.object({
  email,
  password,
});

// Registration accepts username optionally because the controller's
// current INSERT doesn't require it; we keep that contract.
const registerSchema = z.object({
  full_name: fullName,
  email,
  password: strongPassword,
  username: username.optional(),
});

const forgotPasswordSchema = z.object({
  email,
});

const verifyCodeSchema = z.object({
  email,
  code: resetCode,
});

const resetPasswordSchema = z.object({
  email,
  code: resetCode,
  new_password: strongPassword,
});

// Email-verified registration. The candidate submits their code from
// the email; the controller looks up the latest pending row by email
// and promotes it into users on success.
const verifyRegistrationSchema = z.object({
  email,
  code: resetCode,
});

// Resend a fresh verification code to an existing pending registration.
// Same shape as forgotPassword — only the email; the server invalidates
// the previous code and issues a new one.
const resendRegistrationCodeSchema = z.object({
  email,
});

module.exports = {
  loginSchema,
  registerSchema,
  forgotPasswordSchema,
  verifyCodeSchema,
  resetPasswordSchema,
  verifyRegistrationSchema,
  resendRegistrationCodeSchema,
};
