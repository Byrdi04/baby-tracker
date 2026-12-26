export const dynamic = 'force-dynamic';

import Link from 'next/link';
import db from '@/lib/db';
import SleepAnalysis from '@/components/sleep/SleepAnalysis';
import { getBabyBirthday, getDayStartHour, getTargetWakeTime, getTimezone } from '@/lib/settings';
import { buildNightRows, resolveTargetWakeTime } from '@/lib/sleep-analysis';

export default function SleepAnalyzePage() {
  const sleepEvents = db
    .prepare(`SELECT * FROM events WHERE type = 'SLEEP' ORDER BY startTime`)
    .all() as any[];

  const timezone = getTimezone() || 'Europe/Copenhagen';
  const birthday = getBabyBirthday();
  const dayStartHour = getDayStartHour();
  const targetSetting = getTargetWakeTime();
  const targetWakeTime = resolveTargetWakeTime(targetSetting, dayStartHour);
  const rows = buildNightRows(sleepEvents, timezone, birthday, targetWakeTime);

  return (
    <main className="min-h-screen p-4 max-w-md mx-auto">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold dark:text-gray-300">🔍 Analyze Sleep</h1>
        <Link href="/sleep" className="text-sm text-gray-600 dark:text-gray-200 hover:underline">
          Back to Sleep
        </Link>
      </header>

      <SleepAnalysis
        rows={rows}
        targetWakeTime={targetWakeTime}
        targetSetting={targetSetting}
        dayStartHour={dayStartHour}
      />
    </main>
  );
}
