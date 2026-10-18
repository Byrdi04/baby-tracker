export const dynamic = 'force-dynamic';

import GrowthToggle, { type GrowthMetric } from '@/components/growth/GrowthToggle';
import WeightView from '@/components/growth/WeightView';
import HeightView from '@/components/growth/HeightView';

export default async function GrowthPage({
  searchParams,
}: {
  searchParams: Promise<{ metric?: string }>;
}) {
  const params = await searchParams;
  const metric: GrowthMetric = params.metric === 'height' ? 'height' : 'weight';

  return (
    <main className="min-h-screen p-4 max-w-md mx-auto">
      <header className="mb-4">
        <h1 className="text-2xl font-bold dark:text-gray-300">📈 Growth</h1>
      </header>

      <GrowthToggle active={metric} />

      {metric === 'height' ? <HeightView /> : <WeightView />}
    </main>
  );
}
