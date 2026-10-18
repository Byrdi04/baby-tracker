'use client';

import { useState } from 'react';
import WeightCharts, { TimeRange } from '@/app/weight/WeightCharts';

type Props = {
  correctedData: any[];
  actualData: any[];
  prematurityActive?: boolean;
  /** Data key holding the user's measurement. */
  valueKey?: 'weight' | 'height';
  /** Unit suffix for the y-axis and tooltip. */
  unit?: string;
  /** Decimal places for the tooltip value. */
  decimals?: number;
};

export default function WeightChartSection({
  correctedData,
  actualData,
  prematurityActive = false,
  valueKey = 'weight',
  unit = 'kg',
  decimals = 2,
}: Props) {
  const [globalRange, setGlobalRange] = useState<TimeRange>('all');

  return (
    <>
      {prematurityActive ? (
        <>
          {/* CHART 1: Corrected Age */}
          <WeightCharts
            chartData={correctedData}
            title="Growth Chart (Corrected Age)"
            controlledRange={globalRange}
            onRangeChange={setGlobalRange}
            valueKey={valueKey}
            unit={unit}
            decimals={decimals}
          />

          {/* CHART 2: Actual Age */}
          <WeightCharts
            chartData={actualData}
            title="Growth Chart (Actual Age)"
            controlledRange={globalRange}
            onRangeChange={setGlobalRange}
            valueKey={valueKey}
            unit={unit}
            decimals={decimals}
          />
        </>
      ) : (
        <>
          {/* Single chart when prematurity is not active */}
          <WeightCharts
            chartData={actualData}
            title="Growth Chart"
            controlledRange={globalRange}
            onRangeChange={setGlobalRange}
            valueKey={valueKey}
            unit={unit}
            decimals={decimals}
          />
        </>
      )}
    </>
  );
}
