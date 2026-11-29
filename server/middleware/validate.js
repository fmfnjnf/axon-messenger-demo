// validateBody — Zod-backed middleware factory.
//
// Usage:
//   const { loginSchema } = require('../schemas/authSchemas')
//   router.post('/login', validateBody(loginSchema), login)
//
// On success: replaces req.body with the PARSED value (coerced + trimmed
//             by the schema), so controllers read canonical data.
// On failure: 400 with a { field, message }[] list so clients can show
//             per-field hints.

function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: 'Validation failed',
        details: result.error.issues.map(issue => ({
          field:   issue.path.join('.') || '(root)',
          message: issue.message,
        })),
      });
    }
    req.body = result.data;
    return next();
  };
}

function validateQuery(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: 'Validation failed',
        details: result.error.issues.map(issue => ({
          field:   issue.path.join('.') || '(root)',
          message: issue.message,
        })),
      });
    }
    // Don't reassign req.query (Express 5 makes it a getter).
    // Attach the parsed copy on a sibling so controllers read typed data.
    req.validatedQuery = result.data;
    return next();
  };
}

module.exports = { validateBody, validateQuery };
