#!/bin/bash
# Run all migrations in order. Safe to re-run — every migration uses IF NOT EXISTS.
# Usage: DATABASE_URL=postgres://user:pass@host/db bash server/db/migrate.sh
# Or:    DB_HOST=... DB_PORT=... DB_NAME=... DB_USER=... DB_PASS=... bash server/db/migrate.sh

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS_DIR="$SCRIPT_DIR/migrations"

# Build connection string from either DATABASE_URL or individual vars
if [ -n "$DATABASE_URL" ]; then
  PSQL_CMD="psql $DATABASE_URL"
else
  export PGHOST="${DB_HOST:-localhost}"
  export PGPORT="${DB_PORT:-5432}"
  export PGDATABASE="${DB_NAME:-axon}"
  export PGUSER="${DB_USER:-postgres}"
  export PGPASSWORD="${DB_PASS:-}"
  PSQL_CMD="psql"
fi

echo "=== MAX Messenger — applying migrations ==="

for file in "$MIGRATIONS_DIR"/[0-9]*.sql; do
  name=$(basename "$file")
  echo -n "  $name ... "
  $PSQL_CMD -v ON_ERROR_STOP=1 -f "$file" > /dev/null
  echo "OK"
done

echo "=== All migrations applied successfully ==="
