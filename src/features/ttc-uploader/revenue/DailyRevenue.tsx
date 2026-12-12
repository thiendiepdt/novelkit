import { useState } from 'react';
import { ChartColumn, Table2 } from 'lucide-react';
import { Tooltip } from '@/shared/components/Tooltip';
import { formatHoa, niceTicks } from './format';
import { binsOf, completenessOf, sumOf, type Completeness, type Series } from './report';

/** About this many dates fit under the columns. */
const MAX_LABELS = 12;

const GAP_TEXT: Record<Exclude<Completeness, 'full'>, string> = {
  partial: 'Chưa đủ dữ liệu',
  none: 'Chưa có dữ liệu',
};

interface DailyRevenueProps {
  /** Names the chart and the table for a screen reader. */
  name: string;
  keys: string[];
  series: Series;
  complete: Completeness[];
  /** Height of the plot, a Tailwind class. */
  height: string;
}

/**
 * Hoa over time: one series, so one colour and no legend. Pale columns are days the app has only
 * part of; days it has nothing of are marked, since an empty place would read as no sales. The same
 * numbers as a table, one press away.
 */
export function DailyRevenue({ name, keys, series, complete, height }: DailyRevenueProps) {
  const [asTable, setAsTable] = useState(false);
  const bins = binsOf(keys).map((bin) => ({
    ...bin,
    hoa: sumOf(series.daily, bin),
    count: sumOf(series.dailyCount, bin),
    state: completenessOf(complete, bin),
  }));
  const ticks = niceTicks(Math.max(0, ...bins.map((b) => b.hoa)));
  const top = ticks[ticks.length - 1] || 1;
  const at = (value: number) => `${(value / top) * 100}%`;
  const step = Math.ceil(bins.length / MAX_LABELS);
  const gaps = bins.some((b) => b.state !== 'full');

  return (
    <div>
      <div className="mb-3 mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-dim">
        {gaps && !asTable && (
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-2 rounded-t-sm bg-gold/35" /> Chưa đủ dữ liệu
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-2 rounded-t-sm bg-white/[0.06]" /> Chưa có dữ liệu
            </span>
          </>
        )}
        <button
          type="button"
          onClick={() => setAsTable((v) => !v)}
          className="ml-auto flex items-center gap-1.5 text-text-secondary hover:text-gold transition-colors cursor-pointer"
        >
          {asTable ? <ChartColumn size={14} /> : <Table2 size={14} />} {asTable ? 'Xem biểu đồ' : 'Xem bảng số'}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-72 overflow-y-auto rounded-lg border border-border-main">
          <table aria-label={`Doanh thu theo thời gian: ${name}`} className="w-full text-sm">
            <thead className="sticky top-0 bg-bg-card-hover text-left text-xs text-text-secondary">
              <tr>
                <th className="px-3 py-2 font-medium">Thời gian</th>
                <th className="px-3 py-2 text-right font-medium">Hoa</th>
                <th className="px-3 py-2 text-right font-medium">Lượt mua</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-main">
              {[...bins].reverse().map((bin) => (
                <tr key={bin.start}>
                  <td className="px-3 py-1.5 text-text-secondary">
                    {bin.label}
                    {bin.state !== 'full' && <span className="text-text-dim"> · {GAP_TEXT[bin.state].toLowerCase()}</span>}
                  </td>
                  <td className="px-3 py-1.5 text-right font-medium tabular-nums text-text-primary">{bin.state === 'none' ? '–' : formatHoa(bin.hoa)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-text-secondary">{bin.state === 'none' ? '–' : formatHoa(bin.count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-2" role="img" aria-label={`Biểu đồ doanh thu: ${name}, tổng ${formatHoa(series.hoa)} hoa`}>
          <div className={`relative w-16 flex-shrink-0 ${height}`}>
            {ticks.map((t) => (
              <span
                key={t}
                className="absolute right-0 translate-y-1/2 text-[11px] leading-none text-text-dim tabular-nums"
                style={{ bottom: at(t) }}
              >
                {formatHoa(t)}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className={`relative ${height}`}>
              {ticks.map((t) => (
                <div
                  key={t}
                  className={`absolute inset-x-0 border-t ${t === 0 ? 'border-border-hover' : 'border-border-main/60'}`}
                  style={{ bottom: at(t) }}
                />
              ))}
              <div className="relative flex h-full gap-0.5">
                {bins.map((bin) => (
                  // The whole height reacts to the mouse, not only the painted part.
                  <Tooltip
                    key={bin.start}
                    delay={0}
                    className="group h-full min-w-0 flex-1 flex-col items-center justify-end rounded-t hover:bg-gold/5"
                    content={
                      <span className="flex flex-col items-center gap-0.5 whitespace-nowrap">
                        {bin.state !== 'none' && <span className="text-sm font-bold tabular-nums text-text-primary">{formatHoa(bin.hoa)} hoa</span>}
                        {bin.count > 0 && <span className="text-[11px] tabular-nums text-text-secondary">{formatHoa(bin.count)} lượt mua</span>}
                        <span className="text-[11px] text-text-dim">{bin.label}</span>
                        {bin.state !== 'full' && <span className="text-[11px] text-gold">{GAP_TEXT[bin.state]}</span>}
                      </span>
                    }
                  >
                    <div
                      data-state={bin.state}
                      className={`w-full max-w-6 rounded-t transition-colors ${
                        bin.state === 'none' ? 'bg-white/[0.06]' : `group-hover:bg-gold-light ${bin.state === 'partial' ? 'bg-gold/35' : 'bg-gold'}`
                      }`}
                      style={{ height: bin.state === 'none' ? '100%' : bin.hoa ? `max(2px, ${at(bin.hoa)})` : 0 }}
                    />
                  </Tooltip>
                ))}
              </div>
            </div>
            <div className="mt-1.5 flex h-4 gap-0.5">
              {bins.map((bin, i) => (
                // The last date ends with its column, so it stays inside the chart.
                <span
                  key={bin.start}
                  className={`flex min-w-0 flex-1 text-[11px] leading-4 text-text-dim tabular-nums ${i === bins.length - 1 ? 'justify-end' : 'justify-center'}`}
                >
                  {(bins.length - 1 - i) % step === 0 && <span className="whitespace-nowrap">{bin.short}</span>}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The runs of days that have data: a line through a day without any would fall to zero there. */
function runsOf(complete: Completeness[]): number[][] {
  const runs: number[][] = [];
  complete.forEach((state, i) => {
    if (state === 'none') return;
    if (i > 0 && complete[i - 1] !== 'none') runs[runs.length - 1].push(i);
    else runs.push([i]);
  });
  return runs;
}

/** The shape of a story's revenue, on its own scale: up, down or one burst. Broken where data is missing. */
export function Sparkline({ daily, complete }: { daily: number[]; complete: Completeness[] }) {
  const max = Math.max(1, ...daily);
  const x = (i: number) => (daily.length > 1 ? (i / (daily.length - 1)) * 100 : 50);
  const y = (value: number) => 22 - (value / max) * 20;
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true" className="h-6 w-28">
      {runsOf(complete).map((run) => (
        <polyline
          key={run[0]}
          points={run.map((i) => `${x(i).toFixed(2)},${y(daily[i]).toFixed(2)}`).join(' ')}
          fill="none"
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          className="stroke-gold/80"
        />
      ))}
    </svg>
  );
}
