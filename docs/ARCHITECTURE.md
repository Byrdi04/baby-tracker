# Architecture

## Stack
- **Framework:** Next.js 15+ (App Router, Turbopack)
- **Database:** SQLite via `better-sqlite3`
- **Charts:** Recharts
- **Styling:** Tailwind CSS v4
- **Language:** TypeScript

## Folder Structure

```
app/                     # Next.js App Router pages + API routes
  page.tsx               # Homepage (recent events + quick buttons)
  layout.tsx             # Root layout (BottomNav, SettingsLink)
  actions.ts             # Server actions (logEvent, fetchHistoryChunk)
  sleep/page.tsx         # Sleep log — stats, timeline, charts
  feed/page.tsx          # Feed log — stats, timeline, charts
  diaper/page.tsx        # Diaper log — charts + event list
  growth/page.tsx        # Growth hub — Weight | Height toggle (WHO percentile charts)
  weight/page.tsx        # Redirects to /growth?metric=weight
  height/page.tsx        # Redirects to /growth?metric=height
  settings/page.tsx      # User settings
  export/page.tsx        # Data export
  import/page.tsx        # CSV import
  api/events/route.ts    # CRUD API for events
  api/settings/route.ts  # Settings read/write API
  api/export/route.ts    # CSV export endpoint
  api/import/route.ts    # CSV import endpoint

components/
  ui/                    # Reusable UI primitives (StatCard, ChartCard)
  events/                # Per-type event item components + EditEventModal
  sleep/                 # Sleep-specific charts and stats
  feed/                  # Feed-specific charts and stats
  weight/                # Weight/growth charts (shared by WeightView + HeightView)
  growth/                # Growth hub: GrowthToggle, WeightView, HeightView
  QuickButtons.tsx       # Homepage action buttons
  BottomNav.tsx          # Bottom navigation bar
  FeedTimeline.tsx       # Feed timeline visualization
  SleepTimeline.tsx      # Sleep timeline visualization
  HistoryList.tsx        # Paginated history component

lib/
  db.ts                  # SQLite connection + schema init
  settings.ts            # Settings CRUD with in-memory cache
  settings-consts.ts     # Settings key definitions + defaults (pure JS, client-safe)
  sleep-logic.ts         # Sleep processing: stats, charts, timeline, probability
  feed-logic.ts          # Feed processing: stats, charts, timeline
  growthTables.ts        # WHO weight-for-age LMS data + shared percentile builder
  growthTablesHeight.ts  # WHO length/height-for-age LMS data (0-60 months)
  growthUtils.ts         # WHO LMS z-score percentile calculator
  constants.ts           # DEPRECATED — re-exports from settings.ts

types/
  events.ts              # TypeScript types: EventType, DiaperData, FeedData, SleepData
```

## Page Pattern
Every page follows the same server-component pattern:

1. Fetch data from SQLite (server-side)
2. Process data through a `lib/*-logic.ts` function
3. Pass processed data to client components (`'use client'`)
4. Render stats → timeline → charts → event list

## API Routes
- `POST /api/events` — Create event (sleep toggles start/stop)
- `GET /api/events` — Check sleep/medicine status
- `PATCH /api/events` — Edit event (time, note, data)
- `DELETE /api/events` — Delete event
- `GET/POST /api/settings` — Read/write settings
- `GET /api/export` — Download CSV export
- `POST /api/import` — Upload CSV import

## Day Boundary
A configurable "day start hour" (default 6 AM) defines logical day boundaries.
Events before that hour roll into the previous day. Set via `dayStartHour` setting.