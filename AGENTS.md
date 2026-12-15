# AGENTS.md

## Project Overview

Internal Telegram Mini App (TMA) for two administrators to book 1.5-hour client appointments during weekday working hours (`11:00–17:00`) synced with Google Calendar via a Google Cloud Service Account.

- **Frontend**: Plain HTML5, CSS3 (Telegram `--tg-theme-*` CSS variables), Vanilla JavaScript ES modules in `public/` with zero frontend build step.
- **Backend**: Self-hosted Node.js HTTP server (`server.mjs`) with standard Fetch API handlers (`.mts`) in `server/functions/`, using `googleapis` (Google Calendar API v3).
- **Publishing**: Production runs as a Docker container on the user's server, managed through Dockge and exposed through Caddy. There is no serverless deployment target.

## Key Directories & Files

- `public/index.html` — Single-page TMA shell (boot screen, access-denied screen, calendar grid view, day schedule view, booking bottom sheet, setup checklist sheet). Loads `https://telegram.org/js/telegram-web-app.js`.
- `public/styles.css` — Mobile-first styles built on `--tg-theme-*` CSS variables with light/dark fallbacks and `color-mix()` semantic availability tokens.
- `public/app.js` — Client state management, Telegram WebApp SDK lifecycle (`ready`, `expand`, `BackButton`, `HapticFeedback`, `themeChanged`), weekday grid rendering, day timeline, booking form validation, and unconfigured demo preview fallback.
- `server/functions/auth.mts` (`GET /api/auth`) — Checks Telegram admin whitelist and reports configuration/demo status.
- `server/functions/events.mts` (`GET /api/events?start=YYYY-MM-DD&end=YYYY-MM-DD`) — Authenticated endpoint returning per-day slot availability and busy intervals from Google Calendar.
- `server/functions/book.mts` (`POST /api/book`) — Authenticated endpoint that validates runtime input types, re-queries Google Calendar for 1.5-hour overlaps, returns `409 Conflict` when an overlap is found, or inserts the event. A single-word «Сборная» with no phone creates a group titled «Сборная»; all other inputs create `Запись: [ФИО] ([Телефон])`.
- `server/functions/group-participants.mts` (`POST /api/group-participants`) — Adds a phone participant only to an existing exact-title «Сборная» / «Сборная группа» event after checking its parent ID and date.
- `server/functions/records.mts` (`DELETE /api/records`) — Deletes only individual `Запись: …` events and linked phone participants. Main groups and arbitrary calendar events are rejected server-side; missing events are idempotent successes.
- `server/lib/records.ts` — Exact group recognition, participant payload validation/storage, and the shared deletion policy.
- `server/lib/auth.ts` — Shared auth logic (whitelist parsing + mandatory HMAC-SHA256 verification of Telegram `initData`, including required `auth_date` freshness checks).
- `server/lib/calendar.ts` — Google Calendar Service Account client (supports raw JSON, escaped `\n`, or Base64 JSON), event normalization (including all-day events), slot builder, and booking creation with overlap check.
- `server/lib/time.ts` — Zero-dependency IANA timezone math (`Intl.DateTimeFormat`) for `11:00–17:00` slots (90-minute bookings with starts every 30 minutes) and RFC3339 timestamp formatting.

## Conventions & Non-Obvious Decisions

1. **Shared backend modules live in `server/lib/`**, separately from the HTTP route handlers in `server/functions/`.
2. **Environment variables are read via `process.env`** and supplied by the local `.env` file or the Docker container environment.
3. **Strict security boundary for Demo Mode**: Unconfigured demo preview mode is only returned when `ALLOWED_TELEGRAM_IDS` AND Google Calendar credentials are both unset. Real `/api/events`, `/api/book`, `/api/group-participants`, and `/api/records` endpoints always reject unauthenticated requests. When the whitelist is enabled, `TELEGRAM_BOT_TOKEN` is mandatory; user-ID headers are never sufficient for authorization.
4. **All-day & cross-boundary events**: `fetchEventsInRange` pads Google Calendar queries by 1 day on each side and converts `start.date`/`end.date` all-day events in `CALENDAR_TIMEZONE` so all-day blocks never leak across midnight due to UTC offsets.
5. **No emojis in UI**: All icons are crisp inline SVGs.
6. **Known booking race**: The overlap check and Google Calendar insert are not atomic. Concurrent requests can both pass the check and create overlapping events. This is an accepted low-frequency operational risk for the two administrators and is documented in README.md; do not describe `409` as a guarantee against simultaneous requests.
7. **Group storage without a database**: Phone participants are separate `transparent` events sharing the parent's start/end and linked by `extendedProperties.private.parentEventId`. They must never affect slot availability or busy counts. Only exact titles «Сборная» and «Сборная группа» form blue group cards, and cards must be filtered to the requested calendar date when a multi-week event array is reused.
8. **Deletion boundary**: UI confirmation is not a security check. The server must fetch each event by ID and independently apply `getDeletionPolicy`; never enable deletion of a main group or arbitrary manual event. A successful mutation remains successful if the following schedule refresh fails.
9. **Group creation through the booking form**: Only a trimmed single-word «Сборная» (case-insensitive) with an empty phone activates `buildBookingSummary`'s group result. Do not broaden this to arbitrary names containing «Сборная» or to «Сборная группа» entered in the form; the latter remains supported only for manually created calendar events.
10. **Day presentation**: `bookingClosed` is based on candidate start times, not on whether earlier events exist. A current day with no remaining starts uses the grey past presentation even if it contains a group. Group cards render once, inline with the other slot cards at their chronological position; individual event descriptions appear as muted notes.
