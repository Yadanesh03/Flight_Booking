# Flight Booking System

A full-stack flight booking platform built to demonstrate backend and system-design
fundamentals: session management, caching, cache-stampede protection, rate limiting, seat
holds with TTLs, concurrency control, database transactions and row locking, and
idempotency — inside a cleanly bounded modular monolith. See `architecture.md` for the full
specification this implementation follows.

**Status:** all implementation phases (Section 24) are complete. The backend API (`apps/api`)
is tested against the spec's 25 must-pass scenarios (Section 23.2) and its 13 system
invariants (Section 26); the React SPA (`apps/web`) covers the full user flow and the admin UI.

## Architecture summary

One Express application (`apps/api`), organized as three bounded modules that talk only
through each other's public `index.ts`:

| Module | Owns | Responsibility |
|---|---|---|
| `auth` | `users`, `oauth_accounts` | Email-verified sign-up (OTP), login, OAuth 2.0 (Google/GitHub), JWT access tokens + Redis sessions, session management, login lockout |
| `flights` | `airports`, `aircraft`, `seats`, `flights` | Catalog, search, seat-layout generation, pricing, admin CRUD, publish |
| `booking` | `flight_seats`, `bookings`, `booking_seats` | Seat map, holds, idempotent booking creation, payment simulation, history |

Shared infrastructure lives in `apps/api/src/platform`: config, logging, the error model, the
DB pool with a transaction helper, both Redis clients with their Lua scripts, the
`getOrFill` cache (in-process singleflight + distributed fill lock), rate limiting,
health/readiness and graceful shutdown. `packages/shared` holds the constants, error codes
and zod schemas both the API and the web app import.

Data stores: MySQL 8.4 (source of truth) and two Redis 7.4+ instances — `redis-cache`
(disposable, LRU) for read-through caches, and `redis-coord` (persisted, no eviction) for
sessions, seat holds, rate limits and fill locks.

## Prerequisites

- Node.js 22+
- Docker (for `docker compose up`) **or** your own local MySQL 8.4+ and Redis 7.4+
  (Redis needs `HEXPIRE`, i.e. real 7.4, not a compatible fork below that version)

## Setup

```bash
npm install
cp .env.example .env        # edit if your MySQL/Redis aren't on the default ports
docker compose up -d        # MySQL + both Redis (see docker-compose.yml)
npm run migrate              # apply the schema
npm run seed                  # airports, aircraft, ~3,500 flights over the next 2 weeks (add -- --days=30 for longer), demo users/bookings
npm run dev                    # API on :8080 (tsx watch), web on http://localhost:5173 (Vite)
```

To start over with a clean dev database (e.g. after pulling a seed change), run
`npm run db:reset -- --yes` and then `npm run seed`. It drops every table and empties both Redis
databases, and refuses to run unless `NODE_ENV=development`.

Without Docker: point `DATABASE_URL`, `REDIS_CACHE_URL` and `REDIS_COORD_URL` in `.env` at
your own instances (with the character set/timezone settings from `infra/mysql/init/` and
the `maxmemory-policy` settings from `infra/redis/*.conf` applied), then run the same
`migrate` / `seed` / `dev` commands.

Seeded accounts (dev only): `admin@example.com` / the value of `SEED_ADMIN_PASSWORD` in
your `.env`, and `user1@example.com` … `user5@example.com` / `password123`.

Seeded catalog: 12 airports, 36 city pairs (72 routes, every airport connected), 6 fictional
airlines (Saffron Air, Monsoon Airways, IndusJet, Peacock Air, Blue Lotus, Deccan Skies), 6-8
departures a day on trunk routes and 2-3 on the rest, with fares that vary by airline, time of
day, day of week and how soon the flight leaves. 15 extra `travellerNN@example.com` accounts exist
only so the demo bookings can make seat maps look lived-in.

## Authentication

- **Sign-up.** By default `POST /api/auth/register` creates the account and signs you in (201).
- **Optional email verification** (`SIGNUP_EMAIL_VERIFICATION=true`, off by default). Register then
  validates the details, hashes the password and emails a 6-digit code (202); no account exists yet. `POST /api/auth/register/verify`
  checks the code and creates the account. Codes expire after 10 minutes, allow 5 wrong guesses
  (counted atomically, so parallel guessing does not help), and can be re-sent once a minute
  (`/register/resend`, at most 5 per sign-up). Without `SMTP_URL` nothing is emailed: in
  development the sign-up screen shows the code, and the API log always contains it.
- **OAuth 2.0 (Google, GitHub).** Authorization code flow with PKCE (S256) and a single-use `state`
  that is also bound to the browser by a short-lived cookie (no login CSRF). A provider-verified
  email links to an existing account, otherwise a password-less account is created. To enable a
  provider, create an OAuth app and register the redirect URI
  `<PUBLIC_BASE_URL>/api/auth/oauth/<google|github>/callback` (in dev:
  `http://localhost:5173/api/auth/oauth/google/callback`), then set `GOOGLE_CLIENT_ID` /
  `GOOGLE_CLIENT_SECRET` (or the `GITHUB_` pair) in `.env`. The buttons appear automatically.
- **JWT + sessions.** Every sign-in creates a Redis session (`sid` cookie, 24 h sliding, 7 days
  absolute) and a 5-minute HS256 JWT access token (`at` cookie). Both are `HttpOnly; SameSite=Lax`.
  Requests with a valid JWT skip the session store; when it expires the session silently issues a
  new one. Trade-off: a revoked session stops working within 5 minutes (logging out on the device
  itself is immediate). Set `JWT_SECRET` (32+ characters) in production; it is required there.
- **Session management.** `/account` lists every device you are signed in on (browser, IP, method,
  last activity), lets you sign one out, or sign out everywhere else
  (`GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`, `POST /api/auth/sessions/revoke-others`).

## Frontend

`apps/web` is a React 19 + Vite + TypeScript SPA (React Router, TanStack Query v5,
Tailwind CSS v4). In dev, Vite proxies `/api` to the API; in app mode the API serves the
built SPA. Either way the browser only talks to its own origin, so there is no CORS setup.

| Route | Page |
|---|---|
| `/` | Home: search widget (airport autocomplete, travellers), recent searches, popular routes |
| `/flights?from&to&date&pax&sort` | Results: 7-day fare calendar, filters (price, departure/arrival time, duration, airline), sort (cheapest, fastest, earliest, latest), seats-left badges, flight details |
| `/flights/:id/seats` | Live seat map (polls every 5 s, paused while the tab is hidden), select up to 6, Continue → hold |
| `/checkout/:id` | Hold countdown (server-clock corrected), passenger forms, payment method, Pay |
| `/bookings`, `/bookings/:ref` | History (infinite scroll, status filter) and the ticket |
| `/login`, `/register` | Auth (password, Google/GitHub when configured, sign-up with emailed code); redirects back to `?next=` |
| `/account` | Profile, sign-in methods, active sessions (revoke one / all others) |
| `/admin/aircraft`, `/admin/flights` | Admin: create aircraft, create/edit/publish/delete drafts, cancel, inventory |

How checkout behaves:
- **Idempotency key:** Pay creates a `crypto.randomUUID()` key and stores it with the request body in
  `sessionStorage` (`checkout:<flightId>`). The same key is reused for network retries (1 s, 2 s, 4 s),
  for `409 BOOKING_IN_PROGRESS` (waiting `Retry-After`), and after a page refresh. If you refresh
  after paying, the stored attempt is replayed to get the booking result back. The key is cleared on
  CONFIRMED or on any terminal failure.
- 401 → login with `next`; 429 → toast showing the `Retry-After` seconds; 503 → "Service temporarily unavailable".
- In dev builds, a "Simulate payment failure" checkbox sends `simulateOutcome: 'DECLINED'`.
- Times are shown in the airport's local timezone. Admins also enter departure and arrival as local airport times.

## Running in "app" mode

```bash
docker compose --profile app up --build
```

Builds the image from `apps/api/Dockerfile` (shared + API + SPA in one multi-stage build) and
runs it next to MySQL and both Redis instances. The API also serves the built SPA, so only
port 8080 needs to be published. When the container starts, `apps/api/docker-entrypoint.sh`
applies pending migrations and runs the idempotent seed: airports, aircraft, flights and the
admin account. Demo users and demo bookings are skipped in production, so register a normal
account in the UI. Without `SMTP_URL` the verification code is in `docker compose logs api`
(look for `EMAIL_NOT_SENT`). Point a browser at `http://localhost:8080`.

Admin login in app mode: `admin@example.com` (or `SEED_ADMIN_EMAIL`), with the password from
`SEED_ADMIN_PASSWORD` in your `.env`, or `admin_dev_password` when that is unset. Set
`SEED_ON_START=false` on the `api` service to skip the seed step.

## Testing

```bash
npm run test:unit          # pure logic: pricing, layout generation, cache primitives, config, ...
npm run test:integration   # full app against real MySQL + Redis (needs the dev stack running)
npm test                   # both
```

Integration tests run against the dedicated `flight_booking_test` database and Redis
logical database `1` — never against your dev data (`tests/integration/helpers/testApp.ts`
refuses to run anywhere else, and truncates/flushes only those before each test).

Everything is green: 298 tests across 19 files, covering all 25 must-pass scenarios from
architecture.md Section 23.2 — concurrent holds and bookings, idempotent retries under
load, cache-stampede protection, seat-status cache races, rate limiting, login lockout,
fault injection (mid-transaction crashes, abandoned bookings), Redis outages (both
instances, independently), flight cancellation, cross-origin rejection, and the
module-boundary ESLint rule.

```bash
npm run lint         # ESLint, including the modules/<name>/index.ts boundary rule
npm run typecheck    # strict TypeScript, no `any`, across api/web/shared/tests
```

## Project layout

See `architecture.md` Section 5 for the full repository layout this follows.

## What's not implemented

- Everything architecture.md Section 2 explicitly excludes: microservices, message queues,
  background workers, real payments/refunds, user-initiated cancellation, notifications, etc.
