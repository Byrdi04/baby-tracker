# Sleep Logic

All sleep processing lives in `lib/sleep-logic.ts`. This is the most complex piece of business logic in the app.

## Pipeline

`processSleepStats(sleepEvents, rollingPeriodDays)` returns everything needed for sleep pages:

```
sleepEvents
  → Sort by startTime
  → Night detection (anchor & stitch)
  → Note-based override (NAP / NIGHT tags)
  → 14-day stats (median daily/night sleep, bedtimes, wake-ups)
  → Chart data (night + nap hours per day)
  → Trend data (30-day rolling total/night/nap lines)
  → Nap duration & start-time distributions
  → Rolling mean data (bedtime, wake-up, night length)
```

## Night Detection Algorithm

### Phase 1: Anchoring
An event is a "night anchor" if ANY of:
- Start time ≥ 22:00 or < 04:30
- End time > 22:00 or < 04:30
- Start ≥ 18:00 AND duration > 3 hours

### Phase 2: Stitching (2 passes)
Non-anchor events are stitched into night sleep when they are close to anchor events:

- **Backwards stitch:** If gap to anchor < 60 min AND start hour ≥ 17 or < 4
- **Forwards stitch:** If gap to anchor < 70 min AND (early morning < 6 OR false-wakeup < 20 min)

### Phase 3: Note Override
Users can override auto-detection via note tags:
- `\n\nNIGHT` — force mark as night sleep
- `\n\nNAP` — force mark as nap

## Key Functions

| Function | Purpose |
|----------|---------|
| `processSleepStats()` | Main pipeline — returns stats, chart data, trends |
| `generateTimelineData()` | Build 7-day timeline visualization data |
| `calculateSleepProbability()` | Compute 24h sleep probability curve |
| `calculateNightWakeups()` | Count wake-ups & longest stretch per night |
| `formatDecimalHours(decimal)` | Convert `10.5` → `"10h 30m"` |
| `decimalToTime(decimal)` | Convert decimal hours → `"HH:MM"` |
| `getDuration(start, end)` | Duration string: `"3h 15m"` or `"45m"` |

## Time Display Convention

**Duration values** (sleep length, daily totals, averages):
- Format: `"#h #m"` — e.g. `"10h 30m"`, `"0h 45m"`
- Use `formatDecimalHours()` from `lib/sleep-logic.ts`

**Clock times** (bedtime, wake-up):
- Format: `"HH:MM"` — e.g. `"22:30"`, `"07:15"`
- Use `decimalToTime()` or `formatTime()` from `lib/sleep-logic.ts`

See `docs/UI_PATTERNS.md` for more on display conventions.