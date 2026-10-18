# UI Patterns & Conventions

## Component Architecture

### Pages (Server Components)
All page files in `app/` are **server components** that:
1. Fetch data from SQLite directly
2. Process data through `lib/*-logic.ts` functions
3. Pass processed data to client components for rendering

### Client Components (`'use client'`)
Interactive components under `components/` are client components using `'use client'`:
- `QuickButtons.tsx` — Action buttons with modal dialogs
- Event items (`SleepItem`, `FeedItem`, etc.) — Render event list entries
- Charts (`SleepCharts`, `FeedCharts`, `WeightCharts`, `DiaperCharts`) — Recharts wrappers
- Timelines (`SleepTimeline`, `FeedTimeline`) — Visual day-over-day timelines
- `EditEventModal` — Inline editing for events

### UI Primitives (`components/ui/`)
Reusable dumb components:
- **`StatCard`** — Key-value card with color theming. Props: `{ label, value, icon?, color? }`
- **`ChartCard`** — Wrapper for charts. Props: `{ title?, children, className? }`

### Event Items (`components/events/`)
- `EventItemShell` — Base layout for all event items
- `SleepItem`, `FeedItem`, `DiaperItem`, `WeightItem`, `HeightItem`, `MedicineItem`, `NoteItem`
- `EventList` — Maps events to their respective item components
- `EditEventModal` — Modal for editing event times, notes, and metadata

## Styling

- **Tailwind CSS v4** with dark mode via `class` strategy
- Dark mode uses `dark:` prefix throughout
- Color palette is ad-hoc (no centralized design tokens)
- Common patterns for cards: `rounded-xl`, `shadow-md`, `p-4`, `bg-white dark:bg-gray-800`

## Chart Patterns

Using Recharts. Common chart pattern:

```tsx
<ResponsiveContainer width="100%" height="100%">
  <BarChart data={data}>
    <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.3} />
    <XAxis dataKey="date" tick={{ fontSize: 12 }} />
    <YAxis tick={{ fontSize: 12 }} />
    <Tooltip content={<CustomComponent />} />
    <Bar dataKey="value" ... />
  </BarChart>
</ResponsiveContainer>
```

## Time Display Conventions

| What | Format | Helper | Example |
|------|--------|--------|---------|
| Duration (sleep, gaps, totals) | `"#h #m"` | `formatDecimalHours()` in `lib/sleep-logic.ts` | `"10h 30m"` |
| Clock time (bedtime, wake, events) | `"HH:MM"` | `decimalToTime()` or `formatTime()` | `"22:30"` |
| Ongoing duration | `"Sleeping for 2h 15m"` | `getDuration()` in QuickButtons | — |
| Weight | `"X.XX kg"` | `toFixed(2)` | `"7.44 kg"` |
| Height | `"XX.X cm"` | `toFixed(1)` | `"74.3 cm"` |

**Important:** When adding new duration displays, always use `#h #m` format — NOT decimal hours (`#.#h`).

## Settings

Settings are stored in SQLite and managed through `lib/settings.ts`:
- In-memory cache with DB refresh on every `get()` call
- Typed helpers: `getDayStartHour()`, `getBabyBirthday()`, `isPrematurityActive()`, etc.
- Settings keys and defaults defined in `lib/settings-consts.ts` (pure JS, safe for client components)

## Handling Note Tags

The app uses a tag system stored in the `note` field to override auto-detection:

- **FEED portion tags:** `\n\nSmall portion/Snack`, `\n\nBig portion`
- **SLEEP type tags:** `\n\nNAP`, `\n\nNIGHT`

When editing notes, the `EditEventModal` manages these tags automatically via helper functions like `applyPortionToNote()` and `stripSleepTypeTags()`.