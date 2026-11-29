# AGENTS.md

## Project Overview

Internal Telegram Mini App (TMA) for two administrators to book 1.5-hour client appointments during weekday working hours (`11:00–17:00`) synced with Google Calendar via a Google Cloud Service Account.

- **Frontend**: Plain HTML5, CSS3 (Telegram `--tg-theme-*` CSS variables), Vanilla JavaScript ES modules in `public/` with zero frontend build step.
- **Backend**: Netlify Functions (`.mts`) in `netlify/functions/` using `googleapis` (Google Calendar API v3) and `@netlify/functions`.
- **Publishing**: `netlify.toml` sets `publish = "public"` and `functions.directory = "netlify/functions"` with `node_bundler = "esbuild"`.

## Key Directories & Files

- `public/index.html` — Single-page TMA shell (boot screen, access-denied screen, calendar grid view, day schedule view, booking bottom sheet, setup checklist sheet). Loads `https://telegram.org/js/telegram-web-app.js`.
- `public/styles.css` — Mobile-first styles built on `--tg-theme-*` CSS variables with light/dark fallbacks and `color-mix()` semantic availability tokens.
- `public/app.js` — Client state management, Telegram WebApp SDK lifecycle (`ready`, `expand`, `BackButton`, `HapticFeedback`, `themeChanged`), weekday grid rendering, day timeline, booking form validation, and unconfigured demo preview fallback.
- `netlify/functions/auth.mts` (`GET /api/auth`) — Checks Telegram admin whitelist and reports configuration/demo status.
- `netlify/functions/events.mts` (`GET /api/events?start=YYYY-MM-DD&end=YYYY-MM-DD`) — Authenticated endpoint returning per-day slot availability and busy intervals from Google Calendar.
- `netlify/functions/book.mts` (`POST /api/book`) — Authenticated endpoint that validates input, re-queries Google Calendar for 1.5-hour overlaps, returns `409 Conflict` on race conditions, or inserts the event (`Запись: [ФИО] ([Телефон])`).
- `netlify/lib/auth.ts` — Shared auth logic (whitelist parsing + optional HMAC-SHA256 verification of Telegram `initData` when `TELEGRAM_BOT_TOKEN` is set).
- `netlify/lib/calendar.ts` — Google Calendar Service Account client (supports raw JSON, escaped `\n`, or Base64 JSON), event normalization (including all-day events), slot builder, and booking creation with overlap check.
- `netlify/lib/time.ts` — Zero-dependency IANA timezone math (`Intl.DateTimeFormat`) for `11:00–17:00` slots (`11:00`, `12:30`, `14:00`, `15:30`, strictly 90 minutes) and RFC3339 timestamp formatting.

## Conventions & Non-Obvious Decisions

1. **Shared backend modules live in `netlify/lib/`** (not inside `netlify/functions/`) so Netlify does not deploy helper files as public endpoints.
2. **Environment variables are always read via `Netlify.env.get()`**, never `process.env`.
3. **Strict security boundary for Demo Mode**: Unconfigured demo preview mode is only returned when `ALLOWED_TELEGRAM_IDS` AND Google Calendar credentials are both unset. Real `/api/events` and `/api/book` endpoints always reject unauthenticated requests (`403` when configured, `503` when unconfigured).
4. **All-day & cross-boundary events**: `fetchEventsInRange` pads Google Calendar queries by 1 day on each side and converts `start.date`/`end.date` all-day events in `CALENDAR_TIMEZONE` so all-day blocks never leak across midnight due to UTC offsets.
5. **No emojis in UI**: All icons are crisp inline SVGs.
