# Height tracking (Growth hub) — plan & decisions

Status: implemented. Documents the agreed design and the WHO data provenance.

## Decisions (grilled with the user)

1. **Navigation**: merge Weight + Height into a single **Growth** bottom tab
   (`/growth`) with a Weight | Height segmented toggle. BottomNav stays at
   5 tabs. `/weight` and `/height` redirect into the hub.
2. **Entry units**: height entered in **cm with one decimal** (e.g. `74.3`).
3. **WHO data range**: full **0–60 months** (length-for-age 0–24 mo, standing
   height-for-age 24–60 mo), boys + girls.
4. **Data placement**: raw WHO `.xlsx` files live at the repo root and are
   gitignored (`*.xlsx`). The generated `lib/growthTablesHeight.ts` is
   committed.
5. **Growth rate stat**: `cm/month` for height (weight keeps `g/day`).

## Data model

- New event type `HEIGHT`, stored like `WEIGHT`:
  `events.data = { "amount": "74.3", "unit": "cm" }`.
- No DB migration needed (`events.type` is free text).

## WHO data provenance

- Source files (from the WHO Child Growth Standards *Length/height-for-age*
  *expanded tables*, percentile form):
  - `tab_lhfa_boys_p_0_2.xlsx`   (boys, 0–24 mo, recumbent length)
  - `tab_lhfa_girls_p_0_2.xlsx`  (girls, 0–24 mo, recumbent length)
  - `tab_lhfa_boys_p_2_5.xlsx`   (boys, 24–60 mo, standing height)
  - `tab_lhfa_girls_p_2_5.xlsx`  (girls, 24–60 mo, standing height)
- These tables include the LMS columns (L, M, S) per month, which is what
  `lib/growthTablesHeight.ts` uses — identical approach to the weight tables.
- `L = 1` for all length/height rows (normal distribution), so the percentile
  math reduces to `value = M * (1 + z*S)`.
- The 24-month anchor is identical in both tables (WHO aligned length and
  standing height there), so the 0–60 month series is continuous.
- Regenerate with:
  `uv run --with openpyxl python3 /tmp/gen_height_tables.py` (script lives in
  the repo conversation history; re-created on demand).

## Files

New:
- `lib/growthTablesHeight.ts` — WHO length/height-for-age LMS tables + `toPercentilePointsHeight`
- `components/growth/WeightView.tsx` — extracted weight page body
- `components/growth/HeightView.tsx` — height mirror (cm units, cm/mo rate)
- `components/growth/GrowthToggle.tsx` — Weight | Height segmented control
- `components/events/HeightItem.tsx` — height event row (cm + percentile + cm/mo)
- `app/growth/page.tsx` — Growth hub page
- `app/height/page.tsx` — redirect → `/growth?metric=height`

Modified:
- `lib/growthTables.ts` — extracted shared `buildPercentilePoints(table, …)` (weight API unchanged)
- `app/weight/WeightCharts.tsx` — `valueKey` / `unit` / `decimals` props (defaults keep weight behavior)
- `components/weight/WeightChartSection.tsx` — pass-through of the new props
- `app/weight/page.tsx` — redirect → `/growth?metric=weight`
- `components/BottomNav.tsx` — Weight tab → Growth tab
- `components/QuickButtons.tsx` — single **Growth** quick button opening a combined
  Weight (grams) + Height (cm) modal; the separate Weight/Height buttons are gone
- `components/events/EventList.tsx` — HEIGHT case
- `components/events/EditEventModal.tsx` — HEIGHT edit branch (cm)
- `app/api/import/route.ts` — HEIGHT import case (cm)
- `types/events.ts` — `HeightData`
- docs (`DATA_MODEL.md`, `ARCHITECTURE.md`, `UI_PATTERNS.md`), import/export page copy

## Notes / follow-ups

- Height percentile uses the same `calculateInterpolatedPercentile` from
  `lib/growthUtils.ts` (unit-agnostic) and honours corrected-age (prematurity)
  exactly like weight.
- Above ~5 years the height percentile returns "—" (table ends at 60 months).
- The 85%-clamp in the percentile display is shared with weight.

## Retrospective (2026-10-18)

### What worked
- The WHO `*_p_0_2` / `*_p_2_5` "percentile" files **also contain the LMS
  columns** (`L`, `M`, `S`) — so the height tables were generated exactly like
  the weight tables instead of interpolating percentile curves. Don't let the
  "p" filename mislead: use the L/M/S columns, not the `P*` columns.
- `L = 1` for every length/height row, so the math reduces to a plain normal
  distribution (`value = M * (1 + z*S)`).
- Extracting the weight page body into `WeightView` and parameterising
  `WeightCharts`/`WeightChartSection` (`valueKey`, `unit`, `decimals`) meant
  zero behavioural change to the existing weight feature — verified by the
  weight view still passing on `/growth`.
- The percentile math was verified headlessly (no DB writes) by running the TS
  modules directly with `tsx`; the full page was then smoke-tested with a
  transient event (`POST` → render → `DELETE`), which left no trace in the
  user's data.

### Gotchas
- Raw WHO `.xlsx` files are **not** versioned (`*.xlsx` is gitignored). Only
  `lib/growthTablesHeight.ts` is committed. To regenerate, re-create the
  `gen_height_tables.py` conversion script on demand (it reads the 4 xlsx and
  emits the TS; it lived in `/tmp`).
- `calculateInterpolatedPercentile` clamps the display to `> 85%` — height
  inherits this behaviour from weight.
- A measurement logged at a non-midnight time on the exact birth date
  interpolates between month 0 and month 1, so a median-sized baby shows
  ~46–49% rather than exactly 50% (correct WHO behaviour, just worth knowing).

### Open follow-ups
- [ ] Inline "add entry" on the Growth pages (same open TODO as sleep/feed/diaper).
- [ ] Persist the last-selected Weight|Height metric on `/growth` (currently
      defaults to Weight on every visit).
- [ ] Height beyond 5 years is unsupported (LMS table ends at 60 months).
