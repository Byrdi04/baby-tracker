// lib/sleep-analysis.ts
// Pure (server + client safe) sleep analysis built on the app's night classification.
// Moments in time are measured with real timestamps; clock times use the configured timezone.

import { classifyNightEvents } from './sleep-logic';

export const SCORE_WEIGHTS = { shortGap: 0.5, longGap: 1.5, extraWake: 0.25 };
export const SHORT_GAP_MIN = 30;
export const LONG_AWAKE_MIN = 45;
export const HARD_CAP_AWAKE_MIN = 60;
export const HARD_CAP_SCORE = 8.0;
export const TARGET_TOLERANCE_MIN = 15;

export function parseHHMM(value?: string | null): number | null {
  if (!value) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h + min / 60;
}

export function resolveTargetWakeTime(setting: string | undefined | null, dayStartHour: number): number {
  return parseHHMM(setting) ?? dayStartHour;
}

export function gapPenaltyHours(gapMin: number): number {
  const shortPart = Math.min(gapMin, SHORT_GAP_MIN);
  const longPart = Math.max(0, gapMin - SHORT_GAP_MIN);
  return (SCORE_WEIGHTS.shortGap * shortPart + SCORE_WEIGHTS.longGap * longPart) / 60;
}

export type NightSegment = { start: number; end: number };

export type NightRow = {
  date: string; // evening date, YYYY-MM-DD (local)
  nightStartISO: string;
  nightEndISO: string;
  bedtime: number; // hours since 18:00 (19:30 -> 1.5, 23:30 -> 5.5)
  wakeTime: number; // decimal hours 0-24 local
  timeInBedMin: number;
  sleepMin: number;
  awakeMin: number;
  wakes: number;
  longestMin: number;
  maxGapMin: number;
  efficiency: number;
  score: number;
  weekday: number; // 0 = Monday
  isWeekend: boolean;
  ageMonths: number;
  ageDays: number;
  napComplete: boolean;
  napCount: number | null;
  napTotalMin: number | null;
  lastNapEndTime: number | null; // decimal hours 0-24
  wakeWindowMin: number | null;
  daySleepMin: number | null;
  prevScore: number | null;
  wakeDevMin: number | null;
  flags: string[];
};

type TZParts = { y: number; m: number; d: number; hour: number; min: number; sec: number; ms: number };

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(tz: string): Intl.DateTimeFormat {
  let f = formatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(tz, f);
  }
  return f;
}

export function tzParts(ms: number, tz: string): TZParts {
  const parts = getFormatter(tz).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    y: get('year'),
    m: get('month'),
    d: get('day'),
    hour: get('hour'),
    min: get('minute'),
    sec: get('second'),
    ms: ((ms % 1000) + 1000) % 1000,
  };
}

function signedMinutesDiff(actual: number, target: number): number {
  let diff = (actual - target) * 60;
  if (diff > 720) diff -= 1440;
  if (diff < -720) diff += 1440;
  return Math.round(diff * 10) / 10;
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function localDateKey(ms: number, tz: string): string {
  const p = tzParts(ms, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

function localHourDec(ms: number, tz: string): number {
  const p = tzParts(ms, tz);
  return p.hour + p.min / 60;
}

function localMinuteOfDay(ms: number, tz: string): number {
  const p = tzParts(ms, tz);
  return p.hour * 60 + p.min + p.sec / 60;
}

function weekdayOfDateKey(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return (js + 6) % 7; // 0 = Monday
}

function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function mergeSegments(segments: NightSegment[], mergeGapMs: number): NightSegment[] {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const out: NightSegment[] = [];
  for (const seg of sorted) {
    const last = out[out.length - 1];
    if (last && seg.start <= last.end + mergeGapMs) {
      last.end = Math.max(last.end, seg.end);
    } else {
      out.push({ start: seg.start, end: seg.end });
    }
  }
  return out;
}

export function buildNightRows(
  sleepEvents: any[],
  tz: string,
  birthday?: string | null,
  targetWakeTime?: number | null
): NightRow[] {
  const completed = sleepEvents
    .filter((e) => e.endTime)
    .map((e) => ({
      id: e.id as number,
      startMs: new Date(e.startTime).getTime(),
      endMs: new Date(e.endTime).getTime(),
    }))
    .filter((e) => Number.isFinite(e.startMs) && Number.isFinite(e.endMs) && e.endMs > e.startMs);

  const nightIds = classifyNightEvents(sleepEvents, (d: Date) => localHourDec(d.getTime(), tz));

  // Daytime (nap) sleeps keyed by the local calendar date they start on.
  const daySleepsByDate = new Map<string, NightSegment[]>();
  for (const e of completed) {
    if (nightIds.has(e.id)) continue;
    const key = localDateKey(e.startMs, tz);
    const list = daySleepsByDate.get(key) ?? [];
    list.push({ start: e.startMs, end: e.endMs });
    daySleepsByDate.set(key, list);
  }

  // Group night-classified events into nights by evening date.
  const nights = new Map<string, NightSegment[]>();
  for (const e of completed) {
    if (!nightIds.has(e.id)) continue;
    const dayKey = localDateKey(e.startMs, tz);
    const hour = localHourDec(e.startMs, tz);
    const eveningKey = hour < 12 ? addDays(dayKey, -1) : dayKey;
    const list = nights.get(eveningKey) ?? [];
    list.push({ start: e.startMs, end: e.endMs });
    nights.set(eveningKey, list);
  }

  // Birthday anchor at local noon to avoid timezone drift.
  let birthMs: number | null = null;
  if (birthday) {
    const [y, m, d] = birthday.split('-').map(Number);
    birthMs = Date.UTC(y, m - 1, d, 12);
  }

  const rows: NightRow[] = [];
  const sortedKeys = [...nights.keys()].sort();

  for (const dateKey of sortedKeys) {
    const noonNext = Date.UTC(
      ...[Number(dateKey.slice(0, 4)), Number(dateKey.slice(5, 7)) - 1, Number(dateKey.slice(8, 10)) + 1],
      12
    );
    // Drop stray morning segments recorded after noon the following day.
    const raw = [...(nights.get(dateKey) ?? [])]
      .sort((a, b) => a.start - b.start)
      .filter((s) => s.start < noonNext);
    if (raw.length === 0) continue;

    const segments = mergeSegments(raw, 0);
    const flags: string[] = [];

    // Only consider the part up to noon the next day for the night's end.
    const first = segments[0];
    let lastEnd = segments[segments.length - 1].end;
    const trimmed = segments.filter((s) => s.start < lastEnd);
    const nightStart = first.start;
    const nightEnd = lastEnd;

    const timeInBedMin = (nightEnd - nightStart) / 60000;
    const sleepMin = trimmed.reduce((sum, s) => sum + (s.end - s.start) / 60000, 0);
    const awakeMin = Math.max(0, timeInBedMin - sleepMin);
    const wakes = Math.max(0, trimmed.length - 1);
    const longestMin = trimmed.reduce((max, s) => Math.max(max, (s.end - s.start) / 60000), 0);
    const efficiency = timeInBedMin > 0 ? sleepMin / timeInBedMin : 0;

    const gapMins: number[] = [];
    for (let i = 0; i < trimmed.length - 1; i++) {
      gapMins.push((trimmed[i + 1].start - trimmed[i].end) / 60000);
    }
    const maxGapMin = gapMins.reduce((max, g) => Math.max(max, g), 0);

    // Flag nights with an unusually long mid-night gap (possibly two separate sleeps).
    if (maxGapMin > 120) flags.push('long_gap');
    if (maxGapMin >= HARD_CAP_AWAKE_MIN) flags.push('very_long_awake');
    else if (maxGapMin >= LONG_AWAKE_MIN) flags.push('long_awake');

    const penalty = gapMins.reduce((sum, g) => sum + gapPenaltyHours(g), 0);
    let score = sleepMin / 60 - penalty - SCORE_WEIGHTS.extraWake * Math.max(0, wakes - 1);
    if (maxGapMin >= HARD_CAP_AWAKE_MIN) score = Math.min(score, HARD_CAP_SCORE);

    const bedtimeRaw = localHourDec(nightStart, tz);
    const bedtime = bedtimeRaw >= 12 ? bedtimeRaw - 18 : bedtimeRaw + 6;
    const wakeTime = localHourDec(nightEnd, tz);

    const weekday = weekdayOfDateKey(dateKey);
    const isWeekend = weekday >= 5;

    const startOfDay = new Date(
      Date.UTC(Number(dateKey.slice(0, 4)), Number(dateKey.slice(5, 7)) - 1, Number(dateKey.slice(8, 10)))
    ).getTime();

    let ageDays = 0;
    let ageMonths = 0;
    if (birthMs != null) {
      ageDays = Math.max(0, Math.round((startOfDay - birthMs) / 86400000));
      ageMonths = Math.round((ageDays / 365.25) * 12 * 10) / 10;
    }

    // Daytime (nap) features for the calendar day the night starts on.
    const daySegs = mergeSegments(daySleepsByDate.get(dateKey) ?? [], 15 * 60000);
    const daytimeOnly = daySegs.filter((s) => {
      const h = localHourDec(s.start, tz);
      return h >= 6; // exclude very early morning leftovers
    });

    // Daycare blindness: weekdays with no sleep recorded in the 09:00-14:15 window are incomplete.
    let hasDaycareWindowSleep = false;
    for (const s of daytimeOnly) {
      const startMin = localMinuteOfDay(s.start, tz);
      const endMin = localMinuteOfDay(s.end, tz);
      if (startMin < 14 * 60 + 15 && endMin > 9 * 60) {
        hasDaycareWindowSleep = true;
        break;
      }
    }
    const napComplete = isWeekend || hasDaycareWindowSleep;

    let napCount: number | null = null;
    let napTotalMin: number | null = null;
    let lastNapEndTime: number | null = null;
    let wakeWindowMin: number | null = null;
    let daySleepMin: number | null = null;

    if (napComplete) {
      napCount = daytimeOnly.length;
      napTotalMin = daytimeOnly.reduce((sum, s) => sum + (s.end - s.start) / 60000, 0);
      daySleepMin = napTotalMin;
      if (daytimeOnly.length > 0) {
        const lastNapEnd = daytimeOnly[daytimeOnly.length - 1].end;
        lastNapEndTime = localHourDec(lastNapEnd, tz);
        const ww = (nightStart - lastNapEnd) / 60000;
        if (ww >= 0 && ww < 24 * 60) wakeWindowMin = ww;
      }
    }

    rows.push({
      date: dateKey,
      nightStartISO: new Date(nightStart).toISOString(),
      nightEndISO: new Date(nightEnd).toISOString(),
      bedtime,
      wakeTime,
      timeInBedMin,
      sleepMin,
      awakeMin,
      wakes,
      longestMin,
      maxGapMin,
      efficiency,
      score,
      weekday,
      isWeekend,
      ageMonths,
      ageDays,
      napComplete,
      napCount,
      napTotalMin,
      lastNapEndTime,
      wakeWindowMin,
      daySleepMin,
      prevScore: null,
      wakeDevMin: targetWakeTime != null ? signedMinutesDiff(wakeTime, targetWakeTime) : null,
      flags,
    });
  }

  rows.sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 1; i < rows.length; i++) {
    if (addDays(rows[i - 1].date, 1) === rows[i].date) {
      rows[i].prevScore = rows[i - 1].score;
    }
  }

  return rows;
}

// ===================== STATISTICS =====================

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[Math.min(base + 1, sorted.length - 1)];
  return sorted[base] + rest * (next - sorted[base]);
}

function averageRanks(values: number[]): number[] {
  const idx = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array(values.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[idx[k].i] = avg;
    i = j + 1;
  }
  return ranks;
}

export function spearman(xs: number[], ys: number[]): number {
  if (xs.length < 3) return 0;
  const rx = averageRanks(xs);
  const ry = averageRanks(ys);
  const mx = rx.reduce((a, b) => a + b, 0) / rx.length;
  const my = ry.reduce((a, b) => a + b, 0) / ry.length;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < rx.length; i++) {
    num += (rx[i] - mx) * (ry[i] - my);
    dx += (rx[i] - mx) ** 2;
    dy += (ry[i] - my) ** 2;
  }
  if (dx === 0 || dy === 0) return 0;
  return num / Math.sqrt(dx * dy);
}

function fisherCI(r: number, n: number): [number, number] {
  if (n <= 3) return [-1, 1];
  const clamped = Math.max(-0.9999, Math.min(0.9999, r));
  const z = 0.5 * Math.log((1 + clamped) / (1 - clamped));
  const se = 1 / Math.sqrt(n - 3);
  const lo = Math.tanh(z - 1.96 * se);
  const hi = Math.tanh(z + 1.96 * se);
  return [Math.round(lo * 100) / 100, Math.round(hi * 100) / 100];
}

function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function permutationP(xs: number[], ys: number[], observedRho: number, iterations = 2000): number {
  const rng = mulberry32(42);
  const shuffled = [...ys];
  let extreme = 0;
  const threshold = Math.abs(observedRho);
  for (let k = 0; k < iterations; k++) {
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    if (Math.abs(spearman(xs, shuffled)) >= threshold) extreme++;
  }
  return (extreme + 1) / (iterations + 1);
}

export type Confidence = 'strong' | 'weak' | 'noise';

export type Predictor = {
  key: string;
  label: string;
  description: string;
  unit?: string;
  mode: 'quartile' | 'discrete' | 'binary' | 'signed' | 'custom';
  value: (row: NightRow) => number | null;
  formatValue?: (v: number) => string;
  formatBin?: (lo: number, hi: number) => string;
  requireNapComplete?: boolean;
};

const clock = (dec: number) => {
  const h = ((dec % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  const adj = mm === 60 ? (hh + 1) % 24 : hh;
  const adjM = mm === 60 ? 0 : mm;
  return `${pad(adj)}:${pad(adjM)}`;
};

const since18 = (v: number) => clock(18 + v);

const hoursMin = (min: number) => {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
};

export const PREDICTORS: Predictor[] = [
  {
    key: 'bedtime',
    label: 'Bedtime',
    description: 'Night sleep onset, hours since 18:00. Later bedtime vs earlier bedtime.',
    mode: 'quartile',
    value: (r) => r.bedtime,
    formatValue: (v) => since18(v),
    formatBin: (lo, hi) => `${since18(lo)}–${since18(hi)}`,
  },
  {
    key: 'wakeWindowMin',
    label: 'Wake window before bed',
    description: 'Time from the end of the last nap to night sleep onset (complete daytime logs only).',
    unit: 'minutes',
    mode: 'quartile',
    value: (r) => (r.napComplete ? r.wakeWindowMin : null),
    formatValue: (v) => hoursMin(v),
    formatBin: (lo, hi) => `${hoursMin(lo)}–${hoursMin(hi)}`,
    requireNapComplete: true,
  },
  {
    key: 'lastNapEndTime',
    label: 'Last nap end time',
    description: 'Clock time the last nap ended (complete daytime logs only).',
    mode: 'quartile',
    value: (r) => (r.napComplete ? r.lastNapEndTime : null),
    formatValue: (v) => clock(v),
    formatBin: (lo, hi) => `${clock(lo)}–${clock(hi)}`,
    requireNapComplete: true,
  },
  {
    key: 'napTotalMin',
    label: 'Total daytime nap time',
    description: 'Sum of all naps on the day (complete daytime logs only).',
    unit: 'minutes',
    mode: 'quartile',
    value: (r) => (r.napComplete ? r.napTotalMin : null),
    formatValue: (v) => hoursMin(v),
    formatBin: (lo, hi) => `${hoursMin(lo)}–${hoursMin(hi)}`,
    requireNapComplete: true,
  },
  {
    key: 'napCount',
    label: 'Number of naps',
    description: 'Naps recorded on the day (complete daytime logs only).',
    mode: 'discrete',
    value: (r) => (r.napComplete ? r.napCount : null),
    formatValue: (v) => (v === 0 ? '0 naps' : `${v} nap${v === 1 ? '' : 's'}`),
    formatBin: (lo, hi) => (lo === hi ? `${lo} nap${lo === 1 ? '' : 's'}` : `${lo}–${hi} naps`),
    requireNapComplete: true,
  },
  {
    key: 'wakeTime',
    label: 'Wake-up time',
    description: 'Final morning wake-up time.',
    mode: 'quartile',
    value: (r) => r.wakeTime,
    formatValue: (v) => clock(v),
    formatBin: (lo, hi) => `${clock(lo)}–${clock(hi)}`,
  },
  {
    key: 'wakeDevMin',
    label: 'Wake-up vs target',
    description: 'How far the morning wake-up was from the target wake-up time (negative = early, positive = late).',
    unit: 'minutes',
    mode: 'signed',
    value: (r) => r.wakeDevMin,
    formatValue: (v) => {
      const m = Math.round(Math.abs(v));
      if (m < 1) return 'on target';
      return `${m}m ${v < 0 ? 'early' : 'late'}`;
    },
  },
  {
    key: 'timeInBedMin',
    label: 'Time in bed (capacity)',
    description: 'From night sleep onset to final morning wake. Does a longer window give more sleep or more awake time?',
    unit: 'minutes',
    mode: 'quartile',
    value: (r) => r.timeInBedMin,
    formatValue: (v) => hoursMin(v),
    formatBin: (lo, hi) => `${hoursMin(lo)}–${hoursMin(hi)}`,
  },
  {
    key: 'prevScore',
    label: 'Previous night score',
    description: 'Night score of the night before (good/bad night recovery).',
    mode: 'quartile',
    value: (r) => r.prevScore,
    formatValue: (v) => v.toFixed(1),
    formatBin: (lo, hi) => `${lo.toFixed(1)}–${hi.toFixed(1)}`,
  },
  {
    key: 'isWeekend',
    label: 'Weekend vs weekday',
    description: 'Weekend nights vs daycare-weekday nights.',
    mode: 'binary',
    value: (r) => (r.isWeekend ? 1 : 0),
    formatValue: (v) => (v === 1 ? 'Weekend' : 'Weekday'),
    formatBin: (lo) => (lo === 1 ? 'Weekend' : 'Weekday'),
  },
];

export type BinStat = {
  label: string;
  lo: number;
  hi: number;
  n: number;
  median: number;
  medianSleepMin: number;
  medianWakes: number;
  medianAwakeMin: number;
  medianEfficiency: number;
  medianMaxGapMin: number;
  longAwakePct: number;
};

export type Finding = {
  predictor: Predictor;
  n: number;
  rho: number;
  ci: [number, number];
  p: number;
  direction: 'positive' | 'negative' | 'none';
  confidence: Confidence;
  splitHalf: [number, number];
  stable: boolean;
  bins: BinStat[];
  scatter: { x: number; y: number; date: string }[];
};

function computeBins(predictor: Predictor, rows: NightRow[]): BinStat[] {
  const points: { x: number; row: NightRow }[] = [];
  for (const r of rows) {
    const v = predictor.value(r);
    if (v != null && Number.isFinite(v)) points.push({ x: v, row: r });
  }
  if (points.length === 0) return [];

  const makeStat = (lo: number, hi: number, label: string, items: { x: number; row: NightRow }[]): BinStat => ({
    label,
    lo,
    hi,
    n: items.length,
    median: median(items.map((i) => i.row.score)),
    medianSleepMin: median(items.map((i) => i.row.sleepMin)),
    medianWakes: median(items.map((i) => i.row.wakes)),
    medianAwakeMin: median(items.map((i) => i.row.awakeMin)),
    medianEfficiency: median(items.map((i) => i.row.efficiency)),
    medianMaxGapMin: median(items.map((i) => i.row.maxGapMin)),
    longAwakePct: items.length
      ? (items.filter((i) => i.row.maxGapMin >= LONG_AWAKE_MIN).length / items.length) * 100
      : 0,
  });

  if (predictor.mode === 'signed') {
    const buckets: { label: string; test: (v: number) => boolean }[] = [
      { label: '>1h early', test: (v) => v < -60 },
      { label: '15–60m early', test: (v) => v >= -60 && v < -TARGET_TOLERANCE_MIN },
      { label: '±15m (on target)', test: (v) => v >= -TARGET_TOLERANCE_MIN && v <= TARGET_TOLERANCE_MIN },
      { label: '15–60m late', test: (v) => v > TARGET_TOLERANCE_MIN && v <= 60 },
      { label: '>1h late', test: (v) => v > 60 },
    ];
    const edges = [-Infinity, -60, -TARGET_TOLERANCE_MIN, TARGET_TOLERANCE_MIN, 60, Infinity];
    return buckets
      .map((b, i) => {
        const items = points.filter((p) => b.test(p.x));
        return items.length
          ? makeStat(edges[i] === -Infinity ? -Infinity : edges[i], edges[i + 1] === Infinity ? Infinity : edges[i + 1], b.label, items)
          : null;
      })
      .filter((b): b is BinStat => b !== null);
  }

  if (predictor.mode === 'binary') {
    const groups = new Map<number, { x: number; row: NightRow }[]>();
    for (const p of points) {
      const key = p.x;
      const list = groups.get(key) ?? [];
      list.push(p);
      groups.set(key, list);
    }
    return [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([key, items]) => makeStat(key, key, predictor.formatBin ? predictor.formatBin(key, key) : String(key), items));
  }

  if (predictor.mode === 'discrete') {
    const groups = new Map<number, { x: number; row: NightRow }[]>();
    for (const p of points) {
      const key = Math.min(4, Math.max(0, Math.round(p.x)));
      const list = groups.get(key) ?? [];
      list.push(p);
      groups.set(key, list);
    }
    return [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([key, items]) =>
        makeStat(
          key,
          key,
          key >= 4 ? '4+ naps' : predictor.formatBin ? predictor.formatBin(key, key) : String(key),
          items
        )
      );
  }

  // quartile (or custom): 4 equal-count bins with distinct edges
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const n = sorted.length;
  const bins: BinStat[] = [];
  const edges = [0, 0.25, 0.5, 0.75, 1].map((q) => quantile(sorted.map((p) => p.x), q));

  // Build contiguous slices so every point is used exactly once.
  const cuts: number[] = [];
  for (let b = 1; b < 4; b++) {
    const idx = Math.min(n, Math.max(1, Math.round((b * n) / 4)));
    cuts.push(idx);
  }
  let prevIdx = 0;
  for (let b = 0; b < 4; b++) {
    const endIdx = b < 3 ? cuts[b] : n;
    const items = sorted.slice(prevIdx, endIdx);
    prevIdx = endIdx;
    if (items.length === 0) continue;
    const lo = items[0].x;
    const hi = items[items.length - 1].x;
    const label = predictor.formatBin ? predictor.formatBin(lo, hi) : `${lo.toFixed(1)}–${hi.toFixed(1)}`;
    bins.push(makeStat(lo, hi, label, items));
  }
  void edges;
  return bins;
}

export function analyzePredictor(predictor: Predictor, rows: NightRow[]): Finding {
  const points: { x: number; y: number; date: string }[] = [];
  const validRows: NightRow[] = [];
  for (const r of rows) {
    const v = predictor.value(r);
    if (v != null && Number.isFinite(v)) {
      points.push({ x: v, y: r.score, date: r.date });
      validRows.push(r);
    }
  }

  if (points.length < 6) {
    return {
      predictor,
      n: points.length,
      rho: 0,
      ci: [-1, 1],
      p: 1,
      direction: 'none',
      confidence: 'noise',
      splitHalf: [0, 0],
      stable: false,
      bins: [],
      scatter: points,
    };
  }

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);

  let rho: number;
  let p: number;
  if (predictor.mode === 'binary') {
    // Point-biserial is not meaningful for a 2-group comparison; use rank correlation of ranks too.
    rho = spearman(xs, ys);
    p = permutationP(xs, ys, rho, 2000);
  } else {
    rho = spearman(xs, ys);
    p = permutationP(xs, ys, rho, 2000);
  }

  const ci = fisherCI(rho, points.length);

  // Split-half stability (chronological halves)
  const half = Math.floor(points.length / 2);
  const rho1 = spearman(xs.slice(0, half), ys.slice(0, half));
  const rho2 = spearman(xs.slice(half), ys.slice(half));
  const stable = Math.sign(rho1) === Math.sign(rho2) && Math.abs(rho1) > 0.1 && Math.abs(rho2) > 0.1;

  let confidence: Confidence = 'noise';
  if (predictor.mode === 'binary') {
    // Compare binned medians via permutation on difference of means of scores.
    const groupA = ys.filter((_, i) => xs[i] === 1);
    const groupB = ys.filter((_, i) => xs[i] === 0);
    if (groupA.length >= 5 && groupB.length >= 5) {
      const diff = quantifyDiff(groupA, groupB);
      const pd = permutationDiffP(groupA, groupB, Math.abs(diff));
      p = pd;
      if (Math.abs(rho) >= 0.25 && pd < 0.01 && stable) confidence = 'strong';
      else if (Math.abs(rho) >= 0.15 && pd < 0.05) confidence = 'weak';
    }
  } else {
    if (Math.abs(rho) >= 0.25 && p < 0.01 && stable) confidence = 'strong';
    else if (Math.abs(rho) >= 0.15 && p < 0.05) confidence = 'weak';
  }

  const direction: Finding['direction'] = rho > 0.05 ? 'positive' : rho < -0.05 ? 'negative' : 'none';

  return {
    predictor,
    n: points.length,
    rho: Math.round(rho * 1000) / 1000,
    ci,
    p: Math.round(p * 10000) / 10000,
    direction,
    confidence,
    splitHalf: [Math.round(rho1 * 100) / 100, Math.round(rho2 * 100) / 100],
    stable,
    bins: computeBins(predictor, validRows),
    scatter: points,
  };
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / (values.length || 1);
}

function quantifyDiff(a: number[], b: number[]): number {
  return mean(a) - mean(b);
}

function permutationDiffP(a: number[], b: number[], observed: number, iterations = 2000): number {
  const rng = mulberry32(7);
  const pooled = [...a, ...b];
  let extreme = 0;
  for (let k = 0; k < iterations; k++) {
    for (let i = pooled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pooled[i], pooled[j]] = [pooled[j], pooled[i]];
    }
    const pa = pooled.slice(0, a.length);
    const pb = pooled.slice(a.length);
    if (Math.abs(quantifyDiff(pa, pb)) >= observed) extreme++;
  }
  return (extreme + 1) / (iterations + 1);
}

export type RegressionResult = {
  n: number;
  r2: number;
  coefficients: { key: string; label: string; beta: number }[];
};

function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// Simple standardized OLS sanity check (not causal).
export function regressionSanityCheck(rows: NightRow[]): RegressionResult | null {
  const usable = rows.filter(
    (r) => r.napComplete && r.wakeWindowMin != null && r.prevScore != null && r.wakeWindowMin < 600
  );
  if (usable.length < 20) return null;

  const specs: { key: string; label: string; get: (r: NightRow) => number }[] = [
    { key: 'bedtime', label: 'Bedtime', get: (r) => r.bedtime },
    { key: 'wakeWindowMin', label: 'Wake window before bed', get: (r) => r.wakeWindowMin as number },
    { key: 'napTotalMin', label: 'Total daytime nap time', get: (r) => r.napTotalMin ?? 0 },
    { key: 'prevScore', label: 'Previous night score', get: (r) => r.prevScore as number },
  ];

  const columns = specs.map((s) => usable.map(s.get));
  const ys = usable.map((r) => r.score);

  const standardize = (vals: number[]) => {
    const m = mean(vals);
    const sd = Math.sqrt(mean(vals.map((v) => (v - m) ** 2))) || 1;
    return vals.map((v) => (v - m) / sd);
  };
  const X = columns.map(standardize);
  const y = standardize(ys);

  const p = X.length + 1;
  const A: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const b: number[] = new Array(p).fill(0);
  const design = usable.map((_, i) => [1, ...X.map((col) => col[i])]);
  for (let r = 0; r < design.length; r++) {
    for (let i = 0; i < p; i++) {
      for (let j = 0; j < p; j++) A[i][j] += design[r][i] * design[r][j];
      b[i] += design[r][i] * y[r];
    }
  }
  const beta = solveLinearSystem(A, b);
  if (!beta) return null;

  const preds = design.map((row) => row.reduce((s, v, i) => s + v * beta[i], 0));
  const ssRes = y.reduce((s, v, i) => s + (v - preds[i]) ** 2, 0);
  const ssTot = y.reduce((s, v) => s + v * v, 0);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;

  return {
    n: usable.length,
    r2: Math.round(r2 * 1000) / 1000,
    coefficients: specs.map((s, i) => ({
      key: s.key,
      label: s.label,
      beta: Math.round(beta[i + 1] * 1000) / 1000,
    })),
  };
}

export type Summary = {
  n: number;
  medianScore: number;
  medianNightSleepMin: number;
  medianAwakeMin: number;
  medianWakes: number;
  medianTimeInBedMin: number;
  medianEfficiency: number;
  medianLongestStretchMin: number;
  medianBedtime: number;
  medianWakeTime: number;
  medianMaxGapMin: number;
  longAwakeNights: number;
  veryLongAwakeNights: number;
  wakeOnTargetPct: number | null;
  wakeEarlyPct: number | null;
  wakeLatePct: number | null;
  best: NightRow[];
  worst: NightRow[];
};

export function summarizeNights(rows: NightRow[]): Summary {
  const byScore = [...rows].sort((a, b) => b.score - a.score);
  return {
    n: rows.length,
    medianScore: median(rows.map((r) => r.score)),
    medianNightSleepMin: median(rows.map((r) => r.sleepMin)),
    medianAwakeMin: median(rows.map((r) => r.awakeMin)),
    medianWakes: median(rows.map((r) => r.wakes)),
    medianTimeInBedMin: median(rows.map((r) => r.timeInBedMin)),
    medianEfficiency: median(rows.map((r) => r.efficiency)),
    medianLongestStretchMin: median(rows.map((r) => r.longestMin)),
    medianBedtime: median(rows.map((r) => r.bedtime)),
    medianWakeTime: median(rows.map((r) => r.wakeTime)),
    medianMaxGapMin: median(rows.map((r) => r.maxGapMin)),
    longAwakeNights: rows.filter((r) => r.maxGapMin >= LONG_AWAKE_MIN).length,
    veryLongAwakeNights: rows.filter((r) => r.maxGapMin >= HARD_CAP_AWAKE_MIN).length,
    ...wakeTargetStats(rows),
    best: byScore.slice(0, 5),
    worst: byScore.slice(-5).reverse(),
  };
}

function wakeTargetStats(rows: NightRow[]) {
  const devs = rows.map((r) => r.wakeDevMin).filter((v): v is number => v != null);
  if (devs.length === 0) return { wakeOnTargetPct: null, wakeEarlyPct: null, wakeLatePct: null };
  const on = devs.filter((d) => Math.abs(d) <= TARGET_TOLERANCE_MIN).length;
  const early = devs.filter((d) => d < -TARGET_TOLERANCE_MIN).length;
  const late = devs.filter((d) => d > TARGET_TOLERANCE_MIN).length;
  return {
    wakeOnTargetPct: Math.round((on / devs.length) * 100),
    wakeEarlyPct: Math.round((early / devs.length) * 100),
    wakeLatePct: Math.round((late / devs.length) * 100),
  };
}

export type TargetBucket = {
  label: string;
  n: number;
  onTargetPct: number;
  earlyPct: number;
  latePct: number;
  medianWakeMin: number; // clock decimal
};

function targetBreakdownBy(rows: NightRow[], valueOf: (r: NightRow) => number | null, labels: string[]): TargetBucket[] {
  const usable: { r: NightRow; v: number }[] = [];
  for (const r of rows) {
    if (r.wakeDevMin == null) continue;
    const v = valueOf(r);
    if (v != null && Number.isFinite(v)) usable.push({ r, v });
  }
  if (usable.length < 12) return [];
  const sorted = [...usable].sort((a, b) => a.v - b.v);
  const n = sorted.length;
  const out: TargetBucket[] = [];
  for (let b = 0; b < 4; b++) {
    const start = Math.round((b * n) / 4);
    const end = Math.round(((b + 1) * n) / 4);
    const items = sorted.slice(start, end);
    if (items.length === 0) continue;
    const devs = items.map((i) => i.r.wakeDevMin as number);
    const on = devs.filter((d) => Math.abs(d) <= TARGET_TOLERANCE_MIN).length;
    const early = devs.filter((d) => d < -TARGET_TOLERANCE_MIN).length;
    const late = devs.filter((d) => d > TARGET_TOLERANCE_MIN).length;
    out.push({
      label: labels[b],
      n: items.length,
      onTargetPct: Math.round((on / devs.length) * 100),
      earlyPct: Math.round((early / devs.length) * 100),
      latePct: Math.round((late / devs.length) * 100),
      medianWakeMin: Math.round(median(items.map((i) => i.r.wakeTime)) * 100) / 100,
    });
  }
  return out;
}

export function targetPlanning(rows: NightRow[]) {
  const bedTimes = rows.map((r) => r.bedtime).filter((v) => Number.isFinite(v));
  const tqs = [...bedTimes].sort((a, b) => a - b);
  const bedEdges = [0, 0.25, 0.5, 0.75, 1].map((q) => quantile(tqs, q));
  const bedLabels = [
    `Earliest bed (${since18(bedEdges[0])}–${since18(bedEdges[1])})`,
    `Earlier bed (${since18(bedEdges[1])}–${since18(bedEdges[2])})`,
    `Later bed (${since18(bedEdges[2])}–${since18(bedEdges[3])})`,
    `Latest bed (${since18(bedEdges[3])}–${since18(bedEdges[4])})`,
  ];
  const tibs = rows.map((r) => r.timeInBedMin).sort((a, b) => a - b);
  const tibEdges = [0, 0.25, 0.5, 0.75, 1].map((q) => quantile(tibs, q));
  const tibLabels = [0, 1, 2, 3].map(
    (i) => `${hoursMin(tibEdges[i])}–${hoursMin(tibEdges[i + 1])} in bed`
  );
  return {
    byBedtime: targetBreakdownBy(rows, (r) => r.bedtime, bedLabels),
    byTimeInBed: targetBreakdownBy(rows, (r) => r.timeInBedMin, tibLabels),
  };
}

export type MonthlyPoint = {
  month: string; // YYYY-MM
  n: number;
  score: number;
  sleep: number; // hours
  awakeMin: number;
  wakes: number;
  bedtime: number;
  wakeTime: number;
};

export function monthlyTrend(rows: NightRow[]): MonthlyPoint[] {
  const groups = new Map<string, NightRow[]>();
  for (const r of rows) {
    const key = r.date.slice(0, 7);
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, items]) => ({
      month,
      n: items.length,
      score: Math.round(median(items.map((i) => i.score)) * 100) / 100,
      sleep: Math.round((median(items.map((i) => i.sleepMin)) / 60) * 100) / 100,
      awakeMin: Math.round(median(items.map((i) => i.awakeMin))),
      wakes: median(items.map((i) => i.wakes)),
      bedtime: Math.round(median(items.map((i) => i.bedtime)) * 100) / 100,
      wakeTime: Math.round(median(items.map((i) => i.wakeTime)) * 100) / 100,
    }));
}

export function analyzeAll(rows: NightRow[]) {
  const findings = PREDICTORS.map((p) => analyzePredictor(p, rows));
  return {
    summary: summarizeNights(rows),
    findings,
    monthly: monthlyTrend(rows),
    regression: regressionSanityCheck(rows),
    target: targetPlanning(rows),
  };
}

export { clock as formatClock, since18 as formatBedtime, hoursMin as formatMin };
