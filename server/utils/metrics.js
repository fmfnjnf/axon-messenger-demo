// In-process metrics. Designed to answer the questions an operator
// actually asks during an incident — "is push delivery failing?",
// "how many users are currently online?", "are messages going out?" —
// without pulling in a full Prometheus / StatsD pipeline.
//
// Counters are monotonic since process start; the consumer endpoint
// (/api/metrics) reports both the current value and the per-process
// uptime so downstream dashboards can derive rates.
//
// All increments are O(1) numeric updates — safe to call inside hot
// paths (every send_message, every push). At ~50 counters this fits
// in <1 KB of process memory.

const counters = Object.create(null)

function inc(name, by = 1) {
  counters[name] = (counters[name] || 0) + by
}

function get(name) {
  return counters[name] || 0
}

// Snapshot of all counters plus derived gauges. The `onlineUsers`
// gauge is read at request time from the in-memory Map kept on the
// Express app (set by index.js); when the optional Redis adapter is
// attached it still reflects the local instance only — multi-instance
// observability is on the to-do list with the rest of the Redis
// migration.
function snapshot(app) {
  const now = Date.now()
  const onlineUsers = app?.get('onlineUsers')
  const onlineCount = onlineUsers instanceof Map ? onlineUsers.size : 0
  let socketCount = 0
  if (onlineUsers instanceof Map) {
    for (const set of onlineUsers.values()) socketCount += set.size
  }
  return {
    timestamp: new Date(now).toISOString(),
    uptime_seconds: Math.round(process.uptime()),
    online_users: onlineCount,
    open_sockets: socketCount,
    counters: { ...counters },
    memory_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
  }
}

module.exports = { inc, get, snapshot }
