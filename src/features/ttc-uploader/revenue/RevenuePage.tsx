import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Flower2, RefreshCw, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { isTauri } from '@/shared/utils/platform';
import { DailyRevenue, Sparkline } from './DailyRevenue';
import { formatHoa } from './format';
import {
  bestDay,
  buildReport,
  dailyAverage,
  daysWithData,
  firstSort,
  longDate,
  PRESETS,
  rangeOf,
  searchStories,
  sortStories,
  type Preset,
  type Range,
  type Report,
  type Sort,
  type SortKey,
  type StoryRow,
} from './report';
import { useRevenue } from './revenueContextDefs';
import type { RevenueEngine, RevenueSnapshot } from './revenueEngine';
import { useRevenueDays } from './useRevenueDays';
import { shortDate, vnClock, vnDayKey } from './vnTime';

const COLUMNS: { key: SortKey; label: string; right?: boolean }[] = [
  { key: 'title', label: 'Truyện' },
  { key: 'hoa', label: 'Doanh thu', right: true },
  { key: 'count', label: 'Lượt mua', right: true },
  { key: 'lastDay', label: 'Gần nhất', right: true },
];

const percent = (part: number, whole: number) =>
  whole > 0 ? `${((part / whole) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%` : '0%';

function Message({ children }: { children: ReactNode }) {
  return (
    <div className="w-full px-4 py-16 text-center">
      <Flower2 size={40} className="mx-auto mb-4 text-text-dim" />
      <p className="text-text-secondary">{children}</p>
    </div>
  );
}

/** "Doanh thu": what each story of the active account brought in, from the ledger on this computer. */
export default function RevenuePage() {
  const { engine, snapshot } = useRevenue();
  if (!isTauri()) return <Message>Doanh thu chỉ có trên bản desktop của NovelKit.</Message>;
  if (!engine || !snapshot) {
    return (
      <Message>
        Đăng nhập TTC ở mục <Link to="/ttc-uploader">TTC Uploader</Link> để xem doanh thu.
      </Message>
    );
  }
  // Another account: its own range, search and open stories.
  return <AccountRevenue key={snapshot.account} engine={engine} snapshot={snapshot} />;
}

function AccountRevenue({ engine, snapshot }: { engine: RevenueEngine; snapshot: RevenueSnapshot }) {
  const { todayKey, covered } = snapshot;
  const [choice, setChoice] = useState<Preset | Range>('30d');
  const firstKey = covered.length > 0 ? vnDayKey(covered[0].from) : todayKey;
  const range = typeof choice === 'string' ? rangeOf(choice, todayKey, firstKey) : choice;
  const { loaded, loading, error } = useRevenueDays(engine, snapshot, range);

  const report = useMemo(() => {
    if (!loaded) return null;
    // Today runs on while a sync reads the new purchases.
    const days = { ...loaded.days, [todayKey]: snapshot.today };
    return buildReport(days, loaded.from, loaded.to, covered, todayKey);
  }, [loaded, snapshot.today, covered, todayKey]);

  const pickDate = (side: keyof Range, key: string) => {
    if (!key) return;
    const next = { ...range, [side]: key > todayKey ? todayKey : key };
    // The other end follows, so the range is never upside down.
    setChoice(next.from <= next.to ? next : { from: next[side], to: next[side] });
  };

  return (
    <div className="w-full px-4 md:px-6 py-4 md:py-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Flower2 size={24} className="text-gold" />
        <h1 className="text-xl md:text-2xl font-bold text-gold">Doanh thu</h1>
        <span className="text-sm text-text-dim">@{snapshot.account}</span>
        <div className="ml-auto flex items-center gap-3 text-xs text-text-dim">
          {snapshot.error ? (
            <span className="text-crimson">Lỗi đồng bộ: {snapshot.error}</span>
          ) : snapshot.syncing ? (
            'Đang đọc thông báo mua chương trên TTC...'
          ) : (
            snapshot.lastSyncAt && `Đồng bộ lúc ${vnClock(snapshot.lastSyncAt)}`
          )}
          <button
            type="button"
            onClick={() => void engine.refresh()}
            disabled={snapshot.syncing}
            className="flex items-center gap-1.5 rounded-lg border border-border-main px-3 py-1.5 text-text-secondary hover:text-gold hover:border-border-hover transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
          >
            <RefreshCw size={14} className={snapshot.syncing ? 'motion-safe:animate-spin' : ''} /> Làm mới
          </button>
        </div>
      </div>

      {/* One row of filters, above all that it scopes */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Khoảng thời gian" className="flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => {
            const active = choice === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                aria-pressed={active}
                onClick={() => setChoice(preset.value)}
                className={`rounded-lg border px-3 py-1.5 text-sm transition-colors cursor-pointer ${
                  active ? 'border-gold/50 bg-gold/15 font-semibold text-gold' : 'border-border-main text-text-secondary hover:border-border-hover hover:text-text-primary'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 text-sm text-text-dim">
          <DateInput label="Từ ngày" value={range.from} max={todayKey} onChange={(key) => pickDate('from', key)} />
          đến
          <DateInput label="Đến ngày" value={range.to} max={todayKey} onChange={(key) => pickDate('to', key)} />
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-crimson/30 bg-crimson/10 p-3 text-sm text-crimson">
          Không đọc được dữ liệu doanh thu trên máy: {error}
        </p>
      )}
      {report && (
        <div className={`flex flex-col gap-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <Overview report={report} />
          <Stories report={report} />
        </div>
      )}
    </div>
  );
}

function DateInput({ label, value, max, onChange }: { label: string; value: string; max: string; onChange: (key: string) => void }) {
  return (
    <input
      type="date"
      aria-label={label}
      value={value}
      max={max}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-lg border border-border-main bg-bg-card px-3 text-sm text-text-primary focus:border-gold/50 focus:outline-none [color-scheme:dark]"
    />
  );
}

function Overview({ report }: { report: Report }) {
  const best = bestDay(report);
  const missing = report.complete.filter((c) => c !== 'full').length;
  const tiles = [
    { label: 'Tổng doanh thu', value: `${formatHoa(report.hoa)} hoa`, detail: `${formatHoa(report.count)} lượt mua`, accent: true },
    { label: 'Trung bình mỗi ngày', value: `${formatHoa(dailyAverage(report, report.complete))} hoa`, detail: `tính trên ${daysWithData(report.complete)} ngày có dữ liệu` },
    { label: 'Ngày cao nhất', value: best < 0 ? '–' : `${formatHoa(report.daily[best])} hoa`, detail: best < 0 ? '' : longDate(report.keys[best]) },
    { label: 'Truyện có doanh thu', value: formatHoa(report.stories.length), detail: '' },
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="min-w-0 rounded-xl border border-border-main bg-bg-card p-4">
            <p className="truncate text-xs text-text-secondary">{tile.label}</p>
            <p className={`mt-1 text-2xl font-bold ${tile.accent ? 'text-gold' : 'text-text-primary'}`}>{tile.value}</p>
            <p className="mt-0.5 min-h-4 truncate text-xs text-text-dim">{tile.detail}</p>
          </div>
        ))}
      </div>

      <section className="rounded-xl border border-border-main bg-bg-card p-4">
        <h2 className="text-sm font-semibold text-text-primary">Tất cả truyện</h2>
        {missing > 0 && (
          <p className="mt-1 text-xs text-text-dim">
            {missing} ngày chưa đủ dữ liệu. TTC chỉ giữ thông báo khoảng 7 ngày, ngày nào app không kịp đọc thì không lấy lại được.
          </p>
        )}
        <DailyRevenue name="tất cả truyện" keys={report.keys} series={report} complete={report.complete} height="h-48" />
      </section>
    </>
  );
}

function Stories({ report }: { report: Report }) {
  const [sort, setSort] = useState<Sort>(firstSort('hoa'));
  const [keyword, setKeyword] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => sortStories(searchStories(report.stories, keyword), sort), [report.stories, keyword, sort]);

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const sortBy = (key: SortKey) => setSort((prev) => (prev.key === key ? { key, desc: !prev.desc } : firstSort(key)));

  return (
    <section className="rounded-xl border border-border-main bg-bg-card">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <h2 className="text-sm font-semibold text-text-primary">Theo truyện</h2>
        <span className="text-xs text-text-dim">Bấm vào một truyện để xem biểu đồ của truyện đó</span>
        <label className="relative ml-auto w-full sm:w-64">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-dim" />
          <input
            type="search"
            aria-label="Tìm truyện"
            placeholder="Tìm truyện..."
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            className="h-9 w-full rounded-lg border border-border-main bg-bg-primary pl-9 pr-3 text-sm text-text-primary placeholder:text-text-dim focus:border-gold/50 focus:outline-none"
          />
        </label>
      </div>

      {rows.length === 0 ? (
        <p className="border-t border-border-main py-10 text-center text-sm text-text-dim">
          {report.stories.length === 0 ? 'Không có doanh thu trong khoảng thời gian này.' : `Không tìm thấy truyện nào cho “${keyword.trim()}”.`}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="border-y border-border-main text-left text-xs text-text-secondary">
              <tr>
                <th className="w-12 px-4 py-2 text-right font-medium">#</th>
                {COLUMNS.map((column) => {
                  const active = sort.key === column.key;
                  const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp;
                  return (
                    <Fragment key={column.key}>
                      <th
                        aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : undefined}
                        className={`px-3 py-1 font-medium ${column.right ? 'text-right' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => sortBy(column.key)}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded py-1 transition-colors cursor-pointer hover:text-gold ${active ? 'font-semibold text-gold' : ''}`}
                        >
                          {column.label} <Icon size={12} className={active ? '' : 'opacity-50'} />
                        </button>
                      </th>
                      {column.key === 'title' && <th className="w-32 whitespace-nowrap px-3 py-2 font-medium">Diễn biến</th>}
                      {column.key === 'hoa' && <th className="w-24 whitespace-nowrap px-3 py-2 text-right font-medium">Tỉ trọng</th>}
                    </Fragment>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-main">
              {rows.map((row, i) => (
                <StoryLine key={row.id} rank={i + 1} row={row} report={report} open={open.has(row.id)} onToggle={() => toggle(row.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function StoryLine({ rank, row, report, open, onToggle }: { rank: number; row: StoryRow; report: Report; open: boolean; onToggle: () => void }) {
  const best = bestDay(row);
  const chartId = `story-revenue-${row.id}`;
  return (
    <>
      <tr onClick={onToggle} className={`cursor-pointer transition-colors ${open ? 'bg-gold/5' : 'hover:bg-white/[0.03]'}`}>
        <td className="px-4 py-2.5 text-right text-xs tabular-nums text-text-dim">{rank}</td>
        <td className="w-full max-w-0 px-3 py-2.5">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={chartId}
            // The row takes the press.
            className="flex w-full min-w-0 items-center gap-2 text-left font-medium text-text-primary cursor-pointer"
          >
            <ChevronDown size={14} className={`shrink-0 text-text-dim transition-transform ${open ? '' : '-rotate-90'}`} />
            <span className="truncate" title={row.title}>
              {row.title}
            </span>
          </button>
        </td>
        <td className="px-3 py-2.5">
          <Sparkline daily={row.daily} complete={report.complete} />
        </td>
        <td className="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap text-text-primary">{formatHoa(row.hoa)}</td>
        <td className="px-3 py-2.5 text-right tabular-nums text-text-secondary">{percent(row.hoa, report.hoa)}</td>
        <td className="px-3 py-2.5 text-right tabular-nums text-text-secondary">{formatHoa(row.count)}</td>
        <td className="px-3 py-2.5 text-right tabular-nums text-text-secondary">{shortDate(row.lastDay)}</td>
      </tr>
      {open && (
        <tr id={chartId} className="bg-gold/5">
          <td colSpan={COLUMNS.length + 3} className="px-4 pb-4 pt-1">
            <p className="mb-2 text-xs text-text-secondary">
              Trung bình <strong className="text-text-primary">{formatHoa(dailyAverage(row, report.complete))} hoa</strong> mỗi ngày
              {best >= 0 && (
                <>
                  {' '}
                  · cao nhất <strong className="text-text-primary">{formatHoa(row.daily[best])} hoa</strong> ({longDate(report.keys[best])})
                </>
              )}
            </p>
            <DailyRevenue name={row.title} keys={report.keys} series={row} complete={report.complete} height="h-36" />
          </td>
        </tr>
      )}
    </>
  );
}
