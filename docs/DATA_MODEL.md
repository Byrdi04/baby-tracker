# Data Model

## Database
SQLite via `better-sqlite3`, stored at `data/baby-tracker.db`.

### `events` Table

| Column    | Type    | Description |
|-----------|---------|-------------|
| `id`      | INTEGER | Primary key, auto-increment |
| `type`    | TEXT    | Event type: `FEED`, `SLEEP`, `DIAPER`, `WEIGHT`, `HEIGHT`, `MEDICINE`, `NOTE` |
| `startTime` | TEXT | ISO 8601 timestamp (e.g. `2025-08-07T14:30:00.000Z`) |
| `endTime` | TEXT    | ISO 8601 timestamp or `NULL` (ongoing sleep) |
| `note`    | TEXT    | Free-text note — also stores tags/overrides (see below) |
| `data`    | TEXT    | JSON string — type-specific payload (see below) |
| `createdAt` | TEXT  | Default `CURRENT_TIMESTAMP` |

### `settings` Table

| Column  | Type | Description |
|---------|------|-------------|
| `key`   | TEXT | Primary key |
| `value` | TEXT | Setting value (always stored as string) |

See `lib/settings-consts.ts` for the full list of settings keys and defaults.

## Event `data` Payload Structure

| Event Type | `data` fields |
|------------|---------------|
| `FEED`     | `{ feedType: "Breastfeeding" \| "Bottle" \| "Solid food" }` |
| `SLEEP`    | `{}` (duration computed from `startTime`/`endTime`) |
| `DIAPER`   | `{ status: "wet" \| "dirty" \| "mixed" }` |
| `WEIGHT`   | `{ amount: string (in kg), unit: "kg" }` |
| `HEIGHT`   | `{ amount: string (in cm, one decimal), unit: "cm" }` |
| `MEDICINE` | `{}` |
| `NOTE`     | `{}` |

## Tag System (Stored in `note`)

### Portion Tags (for FEED events)
- `\n\nSmall portion/Snack` — marks a feed as a snack
- `\n\nBig portion` — marks a feed as a full meal

### Sleep Type Tags (for SLEEP events)
- `\n\nNAP` — overrides auto-detection, marks as nap
- `\n\nNIGHT` — overrides auto-detection, marks as night sleep

These use regex matching with `(?:^|\n\n)TAG$` pattern. See `EditEventModal.tsx` for management UI.

## Event Types

```typescript
export type EventType = 'FEED' | 'SLEEP' | 'DIAPER' | 'NOTE';
```

`WEIGHT` and `MEDICINE` are also valid types but not in the union (they are used at runtime).

## Key TypeScript Types

See `types/events.ts`:
- `EventData` — Union of `DiaperData | FeedData | SleepData | {}`
- `DiaperData` — `{ status: 'wet' | 'dirty' | 'mixed' }`
- `FeedData` — `{ method: 'bottle' | 'breast'; amount?: number; side?: 'left' | 'right' | 'both' }`
- `SleepData` — `{ initiator?: 'rocking' | 'feed' | 'independent' }`