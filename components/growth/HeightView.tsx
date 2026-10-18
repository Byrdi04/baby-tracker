// components/growth/HeightView.tsx
// Height-for-age view, mirroring WeightView. Uses WHO length/height-for-age
// LMS tables (0-60 months) and cm units. Rendered by the Growth hub page.

import db from '@/lib/db';
import WeightChartSection from '@/components/weight/WeightChartSection';
import StatCard from '@/components/ui/StatCard';
import { calculateInterpolatedPercentile } from '@/lib/growthUtils';
import { toPercentilePointsHeight } from '@/lib/growthTablesHeight';
import { getBabyBirthday, getBabyGender, isPrematurityActive, getDueDateOffsetMs } from '@/lib/settings';
import EventList from '@/components/events/EventList';
import PercentileChart from '@/components/weight/PercentileChart';

const DAYS_PER_MONTH = 30.4375;

export default function HeightView() {
  // 1. Fetch User Data
  const stmt = db.prepare(`
    SELECT * FROM events 
    WHERE type = 'HEIGHT' 
    ORDER BY startTime ASC 
  `);
  const heightEventsAsc = stmt.all() as any[];
  const heightEventsDesc = [...heightEventsAsc].reverse();

  // 2. Load WHO growth data from settings
  const birthDate = getBabyBirthday();
  const gender = getBabyGender();
  const prematurityActive = isPrematurityActive();
  const offsetMs = getDueDateOffsetMs(); // 0 when prematurity is off

  // Actual-age growth data (no shift)
  const growthData = toPercentilePointsHeight(gender, birthDate);

  // Corrected-age growth data (shifted so 0-month mark aligns with due date)
  const correctedGrowthData = prematurityActive && offsetMs > 0
    ? toPercentilePointsHeight(gender, birthDate, offsetMs)
    : growthData;

  // ============================================================
  // STATISTICS CALCULATIONS
  // ============================================================
  const latestEvent = heightEventsAsc[heightEventsAsc.length - 1];
  const prevEvent = heightEventsAsc[heightEventsAsc.length - 2];

  const getHeight = (e: any) => e ? parseFloat(JSON.parse(e.data).amount) : 0;
  const latestHeight = getHeight(latestEvent);
  const prevHeight = getHeight(prevEvent);

  let currentPercentile = "—";
  let correctedPercentileStr = "";
  if (latestEvent) {
    const pVal = calculateInterpolatedPercentile(
      latestHeight,
      latestEvent.startTime,
      growthData
    );
    if (pVal) currentPercentile = pVal;

    if (prematurityActive && offsetMs > 0) {
      const correctedVal = calculateInterpolatedPercentile(
        latestHeight,
        latestEvent.startTime, // unshifted — correctedGrowthData already accounts for the offset
        correctedGrowthData
      );
      if (correctedVal) correctedPercentileStr = correctedVal;
    }
  }

  let heightDiffCm = 0;
  let hasHistory = false;

  if (latestEvent && prevEvent) {
    hasHistory = true;
    heightDiffCm = latestHeight - prevHeight;
  }

  let rateLabel = "Growth";
  let rateValue = "—";
  let rateColor: 'green' | 'red' | 'gray' = 'gray';

  const count = heightEventsAsc.length;
  if (count >= 2) {
    const lastIndex = count - 1;
    const pastIndex = Math.max(0, count - 5);

    const evtNow = heightEventsAsc[lastIndex];
    const evtPast = heightEventsAsc[pastIndex];

    const hNow = getHeight(evtNow);
    const hPast = getHeight(evtPast);

    const gainCm = hNow - hPast;
    const timeDiffMs = new Date(evtNow.startTime).getTime() - new Date(evtPast.startTime).getTime();
    const daysDiff = Math.round(timeDiffMs / (1000 * 60 * 60 * 24));

    if (daysDiff > 0) {
      const monthsDiff = daysDiff / DAYS_PER_MONTH;
      const ratePerMonth = gainCm / monthsDiff;

      rateLabel = `Growth (over ${daysDiff}d)`;
      rateValue = `${ratePerMonth > 0 ? '+' : ''}${ratePerMonth.toFixed(1)} cm/mo`;
      rateColor = ratePerMonth >= 0 ? 'green' : 'red';
    }
  }

  // ============================================================
  // CHART DATA PREPARATION
  // ============================================================
  const userPoints = heightEventsAsc.map(event => {
    const height = parseFloat(JSON.parse(event.data).amount) || 0;
    const eventTime = new Date(event.startTime).getTime();

    // Actual age percentile
    const actualPercentile = calculateInterpolatedPercentile(
      height,
      event.startTime,
      growthData
    );

    // Corrected age percentile (if prematurity is active)
    let correctedPercentile: string | null = null;
    if (prematurityActive && offsetMs > 0) {
      correctedPercentile = calculateInterpolatedPercentile(
        height,
        event.startTime, // unshifted — correctedGrowthData is already shifted
        correctedGrowthData
      );
    }

    return {
      timestamp: eventTime,
      height: height,
      percentile: actualPercentile,
      correctedPercentile,
      isUser: true
    };
  });

  const referencePoints = growthData.map(row => ({
    timestamp: new Date(row.date).getTime(),
    p2: row.p2, p7: row.p7, p16: row.p16, p31: row.p31,
    p50: row.p50,
    p69: row.p69, p84: row.p84, p93: row.p93, p98: row.p98,
    isUser: false
  }));

  const correctedReferencePoints = prematurityActive && offsetMs > 0
    ? correctedGrowthData.map(row => ({
        timestamp: new Date(row.date).getTime(),
        p2: row.p2, p7: row.p7, p16: row.p16, p31: row.p31,
        p50: row.p50,
        p69: row.p69, p84: row.p84, p93: row.p93, p98: row.p98,
        isUser: false
      }))
    : referencePoints;

  // ============================================================
  // 5. INTELLIGENT MERGE
  // ============================================================
  const maxUserTime = userPoints.length > 0
    ? userPoints[userPoints.length - 1].timestamp
    : 0;
  const horizonTime = Math.max(Date.now(), maxUserTime);

  const getRelevantReferencePoints = (points: any[]) => {
    const firstFuturePoint = points.find(pt => pt.timestamp > horizonTime);
    const limit = firstFuturePoint ? firstFuturePoint.timestamp : horizonTime;
    return points.filter(pt => pt.timestamp <= limit);
  };

  const relevantActual = getRelevantReferencePoints(referencePoints);
  const relevantCorrected = getRelevantReferencePoints(correctedReferencePoints);

  const combinedActual = [...userPoints.filter(pt => !pt.correctedPercentile ? pt : { ...pt, ...pt }), ...relevantActual]
    .sort((a, b) => a.timestamp - b.timestamp);

  // For the actual-age chart: only the actual percentile
  const actualChartData = combinedActual.map(pt => ({
    timestamp: pt.timestamp,
    height: pt.height,
    ...Object.fromEntries(Object.keys(pt).filter(k => k.startsWith('p')).map(k => [k, (pt as any)[k]])),
    percentile: pt.percentile,
    isUser: pt.isUser
  }));

  // For the corrected-age chart: only the corrected percentile
  const correctedChartData = prematurityActive && offsetMs > 0
    ? (() => {
        const correctedUserPoints = userPoints.filter(pt => pt.correctedPercentile);
        const merged = [...correctedUserPoints, ...relevantCorrected]
          .sort((a, b) => a.timestamp - b.timestamp);
        return merged.map(pt => ({
          timestamp: pt.timestamp,
          height: pt.height,
          ...Object.fromEntries(Object.keys(pt).filter(k => k.startsWith('p')).map(k => [k, (pt as any)[k]])),
          percentile: pt.correctedPercentile,
          isUser: pt.isUser
        }));
      })()
    : actualChartData;

  // ============================================================
  // 6. PERCENTILE TREND DATA
  // ============================================================
  const percentileTrendData = userPoints
    .filter(pt => pt.percentile)
    .map(pt => {
      const safeLabel = pt.percentile || '';
      const numStr = safeLabel.replace(/[^0-9.]/g, '');
      const numVal = parseFloat(numStr);

      return {
        timestamp: pt.timestamp,
        value: isNaN(numVal) ? 50 : numVal,
        label: safeLabel
      };
    });

  return (
    <>
      {/* STATISTICS GRID */}
      <section className="grid grid-cols-2 gap-3 mb-6">

        <StatCard
          label="Current height"
          value={latestHeight > 0 ? `${latestHeight} cm` : '—'}
          color="sky"
        />

        <StatCard
          label="Percentile"
          value={currentPercentile}
          color="blue"
        />

        <StatCard
          label={prematurityActive && correctedPercentileStr ? "Corrected percentile" : "Latest change"}
          value={prematurityActive && correctedPercentileStr
            ? correctedPercentileStr
            : !hasHistory ? "—" : `${heightDiffCm > 0 ? '+' : ''}${heightDiffCm.toFixed(1)} cm`}
          color={prematurityActive && correctedPercentileStr ? "purple" : heightDiffCm >= 0 ? 'green' : 'red'}
        />

        <StatCard
          label={rateLabel}
          value={rateValue}
          color={rateColor}
        />

      </section>

      {/* CHARTS */}
      <WeightChartSection
        actualData={actualChartData}
        correctedData={correctedChartData}
        prematurityActive={prematurityActive && offsetMs > 0}
        valueKey="height"
        unit="cm"
        decimals={1}
      />

      {/* PERCENTILE TREND CHART */}
      <PercentileChart data={percentileTrendData} />

      {/* Height List */}
      <section>
        <h2>All Entries</h2>
        <EventList events={heightEventsDesc} birthDate={birthDate} gender={gender} correctedOffsetMs={offsetMs} />
      </section>
    </>
  );
}
