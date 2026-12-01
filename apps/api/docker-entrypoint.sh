#!/bin/sh
# Production does not migrate on boot inside the app (Section 7.3), so the container applies pending
# migrations and the idempotent seed (catalog + admin; demo users/bookings are skipped in production)
# before starting. Both are no-ops on later restarts.
set -e
node dist/db/migrate.js
if [ "${SEED_ON_START:-true}" = "true" ]; then
  node dist/seed/seed.js
fi
exec "$@"
