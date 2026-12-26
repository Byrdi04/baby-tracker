'use client';

import { useMemo, useState } from 'react';
import {
  BarChart, Bar, LineChart, Line, ScatterChart, Scatter,
  XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ZAxis, Cell, ReferenceLine,
} from 'recharts';
import ChartCard from '@/components/ui/ChartCard';
import StatCard from '@/components/ui/StatCard';
import {
  analyzeAll, formatBedtime, formatClock, formatMin, parseHHMM,
  HARD_CAP_AWAKE_MIN, HARD_CAP_SCORE, LONG_AWAKE_MIN, TARGET_TOLERANCE_MIN,
  type NightRow, type Finding, type Confidence, type Predictor,
} from '@/lib/sleep-analysis';

type RangeKey = 'aug' | '3m' | '6m' | 'all';

const RANGE_LABELS: Record<RangeKey, string> = {
  aug: 'Since 1 Aug',
  '3m': 'Last 3 months',
  '6m': 'Last 6 months',
  all: 'All',
};

function cutoffDate(range: RangeKey, latestDate: string): string | null {
  if (range === 'all') return null;
  if (range === 'aug') return '2026-08-01';
  const [y, m, d] = latestDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCMonth(dt.getUTCMonth() - (range === '3m' ? 3 : 6));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function signedMinutesDiff(actual: number, target: number): number {
  let diff = (actual - target) * 60;
  if (diff > 720) diff -= 1440;
  if (diff < -720) diff += 1440;
  return Math.round(diff * 10) / 10;
}

function formatDeviation(v: number | null): string {
  if (v == null) return '—';
  const m = Math.round(Math.abs(v));
  if (m < 1) return 'on target';
  return `${m}m ${v < 0 ? 'early' : 'late'}`;
}

const CONFIDENCE_STYLES: Record<Confidence, { label: string; className: string }> = {
  strong: { label: 'Strong signal', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' },
  weak: { label: 'Weak signal', className: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200' },
  noise: { label: 'Looks like noise', className: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
};

function formatPredictorValue(p: Predictor, v: number): string {
  return p.formatValue ? p.formatValue(v) : v.toFixed(1);
}

function findingSentence(f: Finding): string {
  if (f.confidence === 'noise' || f.direction === 'none') {
    return `No clear pattern between ${f.predictor.label.toLowerCase()} and night quality.`;
  }
  const better = f.direction === 'positive' ? 'better' : 'worse';
  const higher = f.direction === 'positive' ? 'Higher' : 'Lower';
  if (f.predictor.key === 'isWeekend') {
    return f.direction === 'negative'
      ? 'Weekend nights score slightly lower than weekday nights.'
      : 'Weekend nights score slightly higher than weekday nights.';
  }
  return `${higher} ${f.predictor.label.toLowerCase()} is associated with ${better} nights (rank correlation ${f.rho >= 0 ? '+' : ''}${f.rho.toFixed(2)}).`;
}

const btnClass = (active: boolean) =>
  `px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors ${
    active
      ? 'bg-slate-600 text-white dark:bg-slate-500'
      : 'bg-white dark:bg-slate-600 text-gray-700 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800'
  }`;

type Props = {
  rows: NightRow[];
  targetWakeTime: number;
  targetSetting: string;
  dayStartHour: number;
};

export default function SleepAnalysis({ rows: baseRows, targetWakeTime, targetSetting, dayStartHour }: Props) {
  const [range, setRange] = useState<RangeKey>('aug');
  const [targetEnabled, setTargetEnabled] = useState(true);
  const [targetDraft, setTargetDraft] = useState(formatClock(targetWakeTime));
  const [savedTarget, setSavedTarget] = useState(formatClock(targetWakeTime));
  const [targetNote, setTargetNote] = useState<string | null>(null);

  const parsedTarget = parseHHMM(targetDraft);
  const effectiveTarget = targetEnabled ? parsedTarget ?? targetWakeTime : null;

  // Recompute wake deviation against the currently selected target.
  const allRows = useMemo(
    () =>
      baseRows.map((r) => ({
        ...r,
        wakeDevMin: effectiveTarget == null ? null : signedMinutesDiff(r.wakeTime, effectiveTarget),
      })),
    [baseRows, effectiveTarget]
  );

  const latestDate = allRows.length ? allRows[allRows.length - 1].date : new Date().toISOString().slice(0, 10);
  const cutoff = cutoffDate(range, latestDate);
  const rows = useMemo(
    () => (cutoff ? allRows.filter((r) => r.date >= cutoff) : allRows),
    [allRows, cutoff]
  );
  const analysis = useMemo(() => analyzeAll(rows), [rows]);
  const { summary, findings, monthly, regression, target } = analysis;

  const saveTarget = async () => {
    if (!parsedTarget) {
      setTargetNote('Use HH:MM, e.g. 06:00');
      return;
    }
    const value = formatClock(parsedTarget);
    if (value === savedTarget) return;
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'targetWakeTime', value }),
      });
      if (!res.ok) throw new Error();
      setSavedTarget(value);
      setTargetNote('Saved');
    } catch {
      setTargetNote('Could not save');
    }
  };

  const sortedFindings = useMemo(
    () =>
      [...findings].sort((a, b) => {
        const order = { strong: 0, weak: 1, noise: 2 } as Record<Confidence, number>;
        return order[a.confidence] - order[b.confidence] || Math.abs(b.rho) - Math.abs(a.rho);
      }),
    [findings]
  );

  const tableRows = useMemo(() => [...rows].sort((a, b) => b.score - a.score), [rows]);

  return (
    <div className="space-y-6 pb-6">
      <div className="flex justify-center gap-1.5 flex-wrap">
        {(Object.keys(RANGE_LABELS) as RangeKey[]).map((key) => (
          <button key={key} onClick={() => setRange(key)} className={btnClass(range === key)}>
            {RANGE_LABELS[key]}
          </button>
        ))}
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
        {summary.n} nights · {cutoff ? `${cutoff} → ${latestDate}` : 'all data'}
      </p>

      <section className="bg-slate-100 dark:bg-slate-800 rounded-xl p-3">
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
            <input
              type="checkbox"
              checked={targetEnabled}
              onChange={(e) => setTargetEnabled(e.target.checked)}
            />
            🎯 Target wake-up
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="time"
              value={targetDraft}
              disabled={!targetEnabled}
              onChange={(e) => { setTargetDraft(e.target.value); setTargetNote(null); }}
              onBlur={saveTarget}
              className="text-sm px-2 py-1 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 disabled:opacity-50"
            />
          </div>
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
          {targetEnabled && parsedTarget
            ? `Goal: wake within ±${TARGET_TOLERANCE_MIN} min of ${formatClock(parsedTarget)} (${formatClock(parsedTarget - TARGET_TOLERANCE_MIN / 60)}–${formatClock(parsedTarget + TARGET_TOLERANCE_MIN / 60)}). How far the wake-up lands from the target is shown per night and as a predictor below.`
            : `Target disabled. Off by default it follows the day-start hour (${String(dayStartHour).padStart(2, '0')}:00).`}
          {targetNote ? ` · ${targetNote}` : ''}
        </p>
        {targetSetting === '' && (
          <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
            Currently following the day-start hour setting; typing a time here pins an explicit target (also editable in Settings).
          </p>
        )}
      </section>

      <section className="grid grid-cols-2 gap-2">
        <StatCard label="Median night score" value={summary.medianScore.toFixed(1)} icon="⭐" color="indigo" />
        <StatCard label="Median night sleep" value={formatMin(summary.medianNightSleepMin)} icon="🌙" color="blue" />
        <StatCard label="Median awake in night" value={formatMin(summary.medianAwakeMin)} icon="👀" color="amber" />
        <StatCard label="Median wake-ups" value={`${summary.medianWakes}`} icon="🔔" color="orange" />
        <StatCard label="Median time in bed" value={formatMin(summary.medianTimeInBedMin)} icon="🛏️" color="purple" />
        <StatCard label="Median sleep efficiency" value={`${Math.round(summary.medianEfficiency * 100)}%`} icon="📊" color="emerald" />
        <StatCard label="Longest awake block (median)" value={formatMin(summary.medianMaxGapMin)} icon="⏳" color="cyan" />
        <StatCard label="Median bedtime → wake" value={`${formatBedtime(summary.medianBedtime)} → ${formatClock(summary.medianWakeTime)}`} icon="🕐" color="gray" />
      </section>

      {targetEnabled && summary.wakeOnTargetPct != null && (
        <section className="bg-slate-100 dark:bg-slate-800 rounded-xl p-3">
          <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-2">
            🎯 Hitting {effectiveTarget != null ? formatClock(effectiveTarget) : ''} — last {summary.n} nights
          </p>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">{summary.wakeOnTargetPct}%</p>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">on target (±{TARGET_TOLERANCE_MIN}m)</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-amber-700 dark:text-amber-300">{summary.wakeEarlyPct}%</p>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">too early</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-blue-700 dark:text-blue-300">{summary.wakeLatePct}%</p>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">too late</p>
            </div>
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-2">
            {summary.longAwakeNights} of {summary.n} nights had a single awake block of {LONG_AWAKE_MIN}m+
            ({summary.veryLongAwakeNights} had one of {HARD_CAP_AWAKE_MIN}m+, which caps the score at 8.0).
          </p>
        </section>
      )}

      <section>
        <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">What the data suggests</h2>
        <div className="space-y-2">
          {sortedFindings.map((f) => {
            const style = CONFIDENCE_STYLES[f.confidence];
            return (
              <div key={f.predictor.key} className="bg-slate-100 dark:bg-slate-800 rounded-xl p-3">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{f.predictor.label}</p>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${style.className}`}>
                    {style.label}
                  </span>
                </div>
                <p className="text-xs text-gray-700 dark:text-gray-300">{findingSentence(f)}</p>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                  n={f.n} · ρ={f.rho >= 0 ? '+' : ''}{f.rho.toFixed(2)} (95% CI {f.ci[0] >= 0 ? '+' : ''}{f.ci[0].toFixed(2)} to {f.ci[1] >= 0 ? '+' : ''}{f.ci[1].toFixed(2)}) · p={f.p < 0.0001 ? '<0.0001' : f.p.toFixed(3)} · split-half ρ {f.splitHalf[0] >= 0 ? '+' : ''}{f.splitHalf[0]} / {f.splitHalf[1] >= 0 ? '+' : ''}{f.splitHalf[1]} {f.stable ? '· stable' : '· unstable'}
                </p>
              </div>
            );
          })}
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-2">
          Confidence labels: <strong>Strong</strong> = |ρ| ≥ 0.25, p &lt; 0.01 and consistent in both halves of the period;
          <strong> Weak</strong> = |ρ| ≥ 0.15 and p &lt; 0.05; otherwise <strong>noise</strong>. These are associations, not proof of cause.
        </p>
      </section>

      {targetEnabled && target.byBedtime.length > 0 && (
        <ChartCard title="Planning toward the wake-up target">
          <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-2 -mt-2">
            Which bedtime / time-in-bed windows put the morning wake-up closest to target? Use these to plan the evening.
          </p>
          <TargetTable title="By bedtime" rows={target.byBedtime} />
          <TargetTable title="By time in bed" rows={target.byTimeInBed} />
        </ChartCard>
      )}

      <ChartCard title="Monthly trend (night score &amp; night sleep)">
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={monthly}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.3} />
              <XAxis dataKey="month" tick={{ fontSize: 10 }} />
              <YAxis yAxisId="left" tick={{ fontSize: 11 }} width={32} domain={[0, 'auto']} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} width={32} unit="h" domain={[0, 'auto']} />
              <Tooltip contentStyle={{ borderRadius: '8px' }} itemStyle={{ fontSize: '12px' }} />
              <Line yAxisId="left" type="monotone" dataKey="score" name="Night score" stroke="#6366f1" strokeWidth={2.5} />
              <Line yAxisId="right" type="monotone" dataKey="sleep" name="Night sleep (h)" stroke="#3b82f6" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-2">
          {monthly.map((m) => `${m.month}: n=${m.n}, score ${m.score}, sleep ${m.sleep}h, wakes ${m.wakes}, awake ${m.awakeMin}m`).join(' · ')}
        </p>
      </ChartCard>

      {findings.map((f) => (
        <PredictorSection key={f.predictor.key} finding={f} />
      ))}

      <ChartCard title={regression ? `Sanity-check model (n=${regression.n}, R²=${regression.r2})` : 'Sanity-check model'}>
        {regression ? (
          <>
            <div className="space-y-1">
              {regression.coefficients.map((c) => (
                <div key={c.key} className="flex items-center justify-between text-xs text-gray-700 dark:text-gray-300">
                  <span>{c.label}</span>
                  <span className="font-semibold tabular-nums">{c.beta >= 0 ? '+' : ''}{c.beta.toFixed(2)}</span>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-2">
              Standardised linear regression on night score (complete daytime logs only). Coefficients near 0 mean no independent
              effect once the other variables are accounted for. R² = {regression.r2} means these four variables explain about{' '}
              {Math.round(regression.r2 * 100)}% of night-to-night variation.
            </p>
          </>
        ) : (
          <p className="text-xs text-gray-500">Not enough complete-day nights in this range.</p>
        )}
      </ChartCard>

      <ChartCard title="Best and worst nights">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 mb-1">Best 5</p>
            <NightMiniList rows={summary.best} />
          </div>
          <div>
            <p className="text-xs font-semibold text-red-700 dark:text-red-300 mb-1">Worst 5</p>
            <NightMiniList rows={summary.worst} />
          </div>
        </div>
      </ChartCard>

      <ChartCard title="All nights (best → worst)">
        <div className="max-h-96 overflow-y-auto -mx-1">
          <table className="w-full text-[11px] text-gray-700 dark:text-gray-300">
            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
              <tr className="text-left text-gray-500 dark:text-gray-400">
                <th className="py-1 pr-1 font-medium">Date</th>
                <th className="py-1 pr-1 font-medium">Bed</th>
                <th className="py-1 pr-1 font-medium">Wake</th>
                <th className="py-1 pr-1 font-medium">In bed</th>
                <th className="py-1 pr-1 font-medium">Sleep</th>
                <th className="py-1 pr-1 font-medium">Awake</th>
                <th className="py-1 pr-1 font-medium">Wakes</th>
                <th className="py-1 pr-1 font-medium">Longest awake</th>
                {targetEnabled && <th className="py-1 pr-1 font-medium">vs target</th>}
                <th className="py-1 font-medium">Score</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((r) => (
                <tr key={r.date} className="border-t border-gray-200 dark:border-gray-700">
                  <td className="py-1 pr-1 whitespace-nowrap">{r.date.slice(5)} {r.isWeekend ? '·wknd' : ''}</td>
                  <td className="py-1 pr-1 whitespace-nowrap">{formatBedtime(r.bedtime)}</td>
                  <td className="py-1 pr-1 whitespace-nowrap">{formatClock(r.wakeTime)}</td>
                  <td className="py-1 pr-1 whitespace-nowrap">{formatMin(r.timeInBedMin)}</td>
                  <td className="py-1 pr-1 whitespace-nowrap">{formatMin(r.sleepMin)}</td>
                  <td className="py-1 pr-1 whitespace-nowrap">{formatMin(r.awakeMin)}</td>
                  <td className="py-1 pr-1">{r.wakes}</td>
                  <td className="py-1 pr-1 whitespace-nowrap">
                    {formatMin(r.maxGapMin)}
                    {r.maxGapMin >= HARD_CAP_AWAKE_MIN && <span title="1h+ awake block — score capped"> 🚩</span>}
                    {r.maxGapMin >= LONG_AWAKE_MIN && r.maxGapMin < HARD_CAP_AWAKE_MIN && <span title="45m+ awake block"> ⚠️</span>}
                  </td>
                  {targetEnabled && <td className="py-1 pr-1 whitespace-nowrap">{formatDeviation(r.wakeDevMin)}</td>}
                  <td className="py-1 font-semibold tabular-nums">{r.score.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ChartCard>

      <section className="text-[11px] text-gray-500 dark:text-gray-400 space-y-1">
        <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">How to read this</h2>
        <p>
          <strong>Night</strong> = night-classified sleep from first onset (after 17:00) to final morning wake (by noon), using the
          same rules as the Sleep page. Manual <code>NIGHT</code>/<code>NAP</code> note tags take precedence.
          <strong> Awake</strong> = all gaps between sleep segments inside that window. “Longest awake” is the largest single gap.
        </p>
        <p>
          <strong>Night score</strong> = night sleep (h) − awake penalty − 0.25 × (wake-ups − 1). The penalty is per gap:
          0.5 × the first 30 min plus 1.5 × every minute beyond 30 min. So 3 × 20 min awake costs 1.00, one 45 min gap
          costs 0.63, one 60 min gap 1.00, one 90 min gap 1.75. <strong>Hard cap:</strong> any night with a single awake block of
          {HARD_CAP_AWAKE_MIN} min or more scores at most {HARD_CAP_SCORE}. Nights with a 45 min+ block are flagged ⚠️, and 1h+ 🚩.
        </p>
        <p>
          <strong>Target wake-up</strong> is on by default and follows the “Target wake-up time” setting (falling back to the
          day-start hour, currently {String(dayStartHour).padStart(2, '0')}:00). “On target” = woke within ±{TARGET_TOLERANCE_MIN} min
          of the target; the predictor “Wake-up vs target” and the planning tables show how bedtimes and time in bed relate to
          hitting it.
        </p>
        <p>
          <strong>Daycare days:</strong> weekday sleep 09:00–14:15 is not logged, so nap-based predictors (wake window, last
          nap end, nap total, nap count) use only days with complete daytime coverage: weekends and weekdays that have a
          recorded nap in the 09:00–14:15 window. Night-based predictors use all nights.
        </p>
        <p>
          Age/development is confounded with everything: see the monthly trend — the child is changing over this period.
          Correlations are rank-based (Spearman) with permutation p-values; split-half checks whether a pattern holds in both
          halves of the range. Treat findings as hypotheses to test, not causal claims.
        </p>
      </section>
    </div>
  );
}

function TargetTable({ title, rows }: { title: string; rows: { label: string; n: number; onTargetPct: number; earlyPct: number; latePct: number; medianWakeMin: number }[] }) {
  return (
    <div className="mb-3">
      <p className="text-xs font-semibold text-gray-700 dark:text-gray-200 mb-1">{title}</p>
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-[11px] text-gray-700 dark:text-gray-300">
          <thead>
            <tr className="text-left text-gray-500 dark:text-gray-400">
              <th className="py-0.5 pr-2 font-medium">Group</th>
              <th className="py-0.5 pr-2 font-medium">n</th>
              <th className="py-0.5 pr-2 font-medium">On target</th>
              <th className="py-0.5 pr-2 font-medium">Early</th>
              <th className="py-0.5 pr-2 font-medium">Late</th>
              <th className="py-0.5 font-medium">Median wake</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.label} className="border-t border-gray-200 dark:border-gray-700">
                <td className="py-0.5 pr-2">{b.label}</td>
                <td className="py-0.5 pr-2">{b.n}</td>
                <td className="py-0.5 pr-2 font-semibold tabular-nums">{b.onTargetPct}%</td>
                <td className="py-0.5 pr-2 tabular-nums">{b.earlyPct}%</td>
                <td className="py-0.5 pr-2 tabular-nums">{b.latePct}%</td>
                <td className="py-0.5 whitespace-nowrap">{formatClock(b.medianWakeMin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function NightMiniList({ rows }: { rows: NightRow[] }) {
  return (
    <div className="space-y-1">
      {rows.map((r) => (
        <div key={r.date} className="text-[11px] text-gray-700 dark:text-gray-300 leading-tight">
          <span className="font-semibold">{r.date.slice(5)}</span> · score {r.score.toFixed(1)}
          {r.maxGapMin >= HARD_CAP_AWAKE_MIN ? ' 🚩' : r.maxGapMin >= LONG_AWAKE_MIN ? ' ⚠️' : ''}
          <br />
          <span className="text-gray-500 dark:text-gray-400">
            {formatMin(r.sleepMin)} sleep, {r.wakes} wakes ({formatMin(r.awakeMin)} awake)
          </span>
        </div>
      ))}
    </div>
  );
}

function PredictorSection({ finding }: { finding: Finding }) {
  const p = finding.predictor;
  const isBinary = p.mode === 'binary';
  const isSigned = p.mode === 'signed';

  const barData = finding.bins.map((b) => ({
    label: b.label,
    score: Math.round(b.median * 100) / 100,
    n: b.n,
    sleep: formatMin(b.medianSleepMin),
    wakes: b.medianWakes,
    awake: formatMin(b.medianAwakeMin),
    eff: `${Math.round(b.medianEfficiency * 100)}%`,
    longAwake: `${Math.round(b.longAwakePct)}%`,
    maxGap: formatMin(b.medianMaxGapMin),
  }));

  const scatterData = finding.scatter.map((s) => ({ x: s.x, y: Math.round(s.y * 100) / 100, date: s.date }));

  return (
    <ChartCard title={p.label}>
      <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3 -mt-2">{p.description}</p>

      {finding.bins.length === 0 ? (
        <p className="text-xs text-gray-500">Not enough data in this range.</p>
      ) : (
        <>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barData} margin={{ top: 4, right: 4, left: -12, bottom: 24 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.3} />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} interval={0} angle={-12} textAnchor="end" height={38} />
                <YAxis tick={{ fontSize: 10 }} domain={[0, 'auto']} />
                <Tooltip
                  contentStyle={{ borderRadius: '8px' }}
                  itemStyle={{ fontSize: '12px' }}
                  formatter={(value: any, name: any, props: any) => {
                    const d = props.payload;
                    return [
                      `${value} (n=${d.n}) · sleep ${d.sleep} · ${d.wakes} wakes · awake ${d.awake} · eff ${d.eff} · 45m+ block ${d.longAwake}`,
                      'Median score',
                    ];
                  }}
                />
                <Bar dataKey="score" name="Median score" radius={[4, 4, 0, 0]}>
                  {barData.map((_, i) => (
                    <Cell key={i} fill="#6366f1" />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto -mx-1 mt-2">
            <table className="w-full text-[11px] text-gray-700 dark:text-gray-300">
              <thead>
                <tr className="text-left text-gray-500 dark:text-gray-400">
                  <th className="py-0.5 pr-2 font-medium">Bin</th>
                  <th className="py-0.5 pr-2 font-medium">n</th>
                  <th className="py-0.5 pr-2 font-medium">Score</th>
                  <th className="py-0.5 pr-2 font-medium">Sleep</th>
                  <th className="py-0.5 pr-2 font-medium">Wakes</th>
                  <th className="py-0.5 pr-2 font-medium">Awake</th>
                  <th className="py-0.5 pr-2 font-medium">Longest</th>
                  <th className="py-0.5 pr-2 font-medium">45m+</th>
                  <th className="py-0.5 font-medium">Eff.</th>
                </tr>
              </thead>
              <tbody>
                {barData.map((b) => (
                  <tr key={b.label} className="border-t border-gray-200 dark:border-gray-700">
                    <td className="py-0.5 pr-2 whitespace-nowrap">{b.label}</td>
                    <td className="py-0.5 pr-2">{b.n}</td>
                    <td className="py-0.5 pr-2 font-semibold tabular-nums">{b.score.toFixed(2)}</td>
                    <td className="py-0.5 pr-2 whitespace-nowrap">{b.sleep}</td>
                    <td className="py-0.5 pr-2">{b.wakes}</td>
                    <td className="py-0.5 pr-2 whitespace-nowrap">{b.awake}</td>
                    <td className="py-0.5 pr-2 whitespace-nowrap">{b.maxGap}</td>
                    <td className="py-0.5 pr-2">{b.longAwake}</td>
                    <td className="py-0.5">{b.eff}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!isBinary && (
            <div className="h-44 mt-3">
              <p className="text-[10px] text-gray-500 dark:text-gray-400 mb-1">
                Each dot is one night ({p.label.toLowerCase()} vs night score)
              </p>
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 4, right: 8, left: -12, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis
                    type="number"
                    dataKey="x"
                    tick={{ fontSize: 9 }}
                    domain={['dataMin', 'dataMax']}
                    tickFormatter={(v) => formatPredictorValue(p, Number(v))}
                    name={p.label}
                  />
                  <YAxis type="number" dataKey="y" tick={{ fontSize: 10 }} domain={[0, 'auto']} name="Score" />
                  <ZAxis range={[16, 17]} />
                  {isSigned && <ReferenceLine x={0} stroke="#22c55e" strokeDasharray="4 4" />}
                  <Tooltip
                    contentStyle={{ borderRadius: '8px' }}
                    itemStyle={{ fontSize: '12px' }}
                    formatter={(value: any, name: any) => [name === 'Score' ? value : formatPredictorValue(p, Number(value)), name]}
                    labelFormatter={() => ''}
                    content={({ active, payload }) => {
                      if (!active || !payload || !payload.length) return null;
                      const d = payload[0].payload as { x: number; y: number; date: string };
                      return (
                        <div className="bg-white dark:bg-gray-800 p-2 border border-gray-100 dark:border-gray-700 shadow-xl rounded-lg text-[11px]">
                          <p className="font-semibold text-gray-800 dark:text-gray-100">{d.date}</p>
                          <p className="text-gray-600 dark:text-gray-300">{p.label}: {formatPredictorValue(p, d.x)}</p>
                          <p className="text-gray-600 dark:text-gray-300">Score: {d.y}</p>
                        </div>
                      );
                    }}
                  />
                  <Scatter data={scatterData} fill="#3b82f6" fillOpacity={0.6} />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      )}
    </ChartCard>
  );
}
