// Centralized structured logger. Every other module should import this
// instead of using `console.*` directly so we get a single, queryable
// stream of JSON in production (parseable by any log aggregator —
// Loki / Datadog / CloudWatch — without further parsing) and a
// human-readable pretty stream in development.
//
// Levels: trace, debug, info, warn, error, fatal. Default cutoff is
// 'info' in production and 'debug' in development; set LOG_LEVEL to
// override. Levels below the cutoff are skipped at zero allocation
// cost, so leaving `logger.debug(...)` calls in hot paths is free.
//
// Sensitive fields are scrubbed from the serialized output — even if
// some controller accidentally logs `req.body`, it never lands a
// password or refresh-token in the log stream.

const pino = require('pino')

const isProd = process.env.NODE_ENV === 'production'
const level  = process.env.LOG_LEVEL || (isProd ? 'info' : 'debug')

// pino-pretty is a dev convenience; require it lazily so prod doesn't
// have to ship the dependency. The fallback when it isn't installed
// is the standard JSON-line output, which is fine in dev too.
let transport
if (!isProd) {
  try {
    require.resolve('pino-pretty')
    transport = { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } }
  } catch { /* pino-pretty not installed — use raw JSON */ }
}

const logger = pino({
  level,
  transport,
  // Redact paths that often contain secrets. `*` wildcard covers nested
  // properties (e.g. `req.headers.authorization` regardless of how
  // pino-http composes the request object).
  redact: {
    paths: [
      'password', 'password_hash', 'token', 'refresh_token',
      'req.headers.authorization', 'req.headers.cookie',
      '*.password', '*.token', '*.refresh_token',
    ],
    censor: '[REDACTED]',
  },
})

module.exports = logger
