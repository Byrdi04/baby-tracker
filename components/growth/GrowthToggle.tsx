// components/growth/GrowthToggle.tsx
// Weight | Height segmented control for the Growth hub. Server-friendly:
// plain <Link>s, no hooks — the active state is passed from the page.

import Link from 'next/link';

export type GrowthMetric = 'weight' | 'height';

const ITEMS: { metric: GrowthMetric; label: string; href: string }[] = [
  { metric: 'weight', label: '⚖️ Weight', href: '/growth?metric=weight' },
  { metric: 'height', label: '📏 Height', href: '/growth?metric=height' },
];

export default function GrowthToggle({ active }: { active: GrowthMetric }) {
  return (
    <div className="flex mb-6 rounded-xl bg-gray-100 dark:bg-gray-800 p-1">
      {ITEMS.map(item => {
        const isActive = item.metric === active;
        return (
          <Link
            key={item.metric}
            href={item.href}
            className={`flex-1 text-center py-2 rounded-lg text-sm font-semibold transition-colors ${
              isActive
                ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-sm'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </div>
  );
}
