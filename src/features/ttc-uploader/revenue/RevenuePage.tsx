import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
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
  mergeReports,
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
import type { AccountRevenue } from './revenueEngines';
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

/** "Doanh thu": what each story brought in, for one account or all of them, from the ledgers on this computer. */
export default function RevenuePage() {
  const { accounts } = useRevenue();
  if (!isTauri()) return <Message>Doanh thu chỉ có trên bản desktop của NovelKit.</Message>;
  if (accounts.length === 0) {
    return (
      <Message>
        Đăng nhập TTC ở mục <Link to="/ttc-uploader">TTC Uploader</Link> để xem doanh thu.
      </Message>
    );
  }
  return <Revenue />;
}

/** Picked in place of a username: every account together. */
const ALL = '*';

function Chip({ active, onClick, children, title }: { active: boolean; onClick: () => void; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={title}
      className={`max-w-64 truncate rounded-lg border px-3 py-1.5 text-sm transition-colors cursor-pointer ${
        active ? 'border-gold/50 bg-gold/15 font-semibold text-gold' : 'border-border-main text-text-secondary hover:border-border-hover hover:text-text-primary'
      }`}
    >
      {children}
    </button>
  );
}

function Revenue() {
  const { engine: activeEngine, accounts, engines: allEngines } = useRevenue();
  const [picked, setPicked] = useState<string | null>(null);
  const [choice, setChoice] = useState<Preset | Range>('30d');

  // The active account until another is picked; an account that was logged out is gone from here too.
  const known = accounts.some((a) => a.engine.account === picked) || (picked === ALL && accounts.length > 1);
  const scope = known && picked !== null ? picked : (activeEngine ?? allEngines[0]).account;
  const engines = useMemo(() => (scope === ALL ? allEngines : allEngines.filter((e) => e.account === scope)), [allEngines, scope]);
  const shown = useMemo(() => accounts.filter((a) => scope === ALL || a.engine.account === scope), [accounts, scope]);

  // The accounts in the background are read seldom: up to date once someone looks.
  useEffect(() => engines.forEach((engine) => engine.refreshIfOld()), [engines]);

  const { todayKey } = shown[0].snapshot;
  const firstKey = shown
    .map(({ snapshot: { covered } }) => (covered.length > 0 ? vnDayKey(covered[0].from) : todayKey))
    .reduce((first, key) => (key < first ? key : first));
  const range = typeof choice === 'string' ? rangeOf(choice, todayKey, firstKey) : choice;
  const version = shown.map(({ snapshot }) => `${snapshot.todayKey}|${snapshot.lastSyncAt}`).join();
  const { loaded, loading, error } = useRevenueDays(engines, range, version);

  const parts = useMemo(
    () =>
      loaded &&
      shown.map(({ name, engine: { account }, snapshot }) => {
        // Today runs on while a sync reads the new purchases.
        const days = { ...loaded.days[account], [snapshot.todayKey]: snapshot.today };
        return { name, account, report: buildReport(days, loaded.from, loaded.to, snapshot.covered, snapshot.todayKey) };
      }),
    [loaded, shown],
  );
  const report = useMemo(() => parts && (parts.length === 1 ? parts[0].report : mergeReports(parts)), [parts]);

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
        <span className="text-sm text-text-dim">{scope === ALL ? `${shown.length} tài khoản` : `@${scope}`}</span>
        <SyncState accounts={shown} onRefresh={() => engines.forEach((engine) => void engine.refresh())} />
      </div>

      {/* The filters, above all that they scope */}
      <div className="flex flex-col gap-2.5">
        {accounts.length > 1 && (
          <div role="group" aria-label="Tài khoản" className="flex flex-wrap gap-1.5">
            <Chip active={scope === ALL} onClick={() => setPicked(ALL)}>
              Tất cả tài khoản
            </Chip>
            {accounts.map(({ name, engine: { account } }) => (
              <Chip key={account} active={scope === account} onClick={() => setPicked(account)} title={`@${account}`}>
                {name}
              </Chip>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label="Khoảng thời gian" className="flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <Chip key={preset.value} active={choice === preset.value} onClick={() => setChoice(preset.value)}>
                {preset.label}
              </Chip>
            ))}
          </div>
          <div className="flex items-center gap-2 text-sm text-text-dim">
            <DateInput label="Từ ngày" value={range.from} max={todayKey} onChange={(key) => pickDate('from', key)} />
            đến
            <DateInput label="Đến ngày" value={range.to} max={todayKey} onChange={(key) => pickDate('to', key)} />
          </div>
        </div>
      </div>

      {shown.map(
        ({ name, engine: { account }, snapshot }) =>
          snapshot.error && (
            <p key={account} className="rounded-lg border border-crimson/30 bg-crimson/10 p-3 text-sm text-crimson break-words">
              Chưa đồng bộ được {name}: {snapshot.error}. Số liệu dưới đây là của lần đồng bộ trước.
            </p>
          ),
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-crimson/30 bg-crimson/10 p-3 text-sm text-crimson">
          Không đọc được dữ liệu doanh thu trên máy: {error}
        </p>
      )}
      {report && parts && (
        <div className={`flex flex-col gap-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <Overview report={report} parts={parts} />
          {parts.length > 1 && <ByAccount parts={parts} total={report.hoa} onPick={setPicked} />}
          {/* Other accounts: another search, other open stories */}
          <Stories key={scope} report={report} />
        </div>
      )}
    </div>
  );
}

function SyncState({ accounts, onRefresh }: { accounts: AccountRevenue[]; onRefresh: () => void }) {
  const syncing = accounts.some((a) => a.snapshot.syncing);
  const times = accounts.map((a) => a.snapshot.lastSyncAt);
  // Of several accounts, the one read longest ago: nothing shown is older.
  const oldest = times.every((time) => time !== null) ? Math.min(...times) : null;
  return (
    <div className="ml-auto flex items-center gap-3 text-xs text-text-dim">
      {syncing ? 'Đang đọc thông báo mua chương trên TTC...' : oldest !== null && `Đồng bộ lúc ${vnClock(oldest)}`}
      <button
        type="button"
        onClick={onRefresh}
        disabled={syncing}
        className="flex items-center gap-1.5 rounded-lg border border-border-main px-3 py-1.5 text-text-secondary hover:text-gold hover:border-border-hover transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
      >
        <RefreshCw size={14} className={syncing ? 'motion-safe:animate-spin' : ''} /> Làm mới
      </button>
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

interface AccountPart {
  name: string;
  account: string;
  report: Report;
}

const missingDays = (report: Report) => report.complete.filter((c) => c !== 'full').length;

/** What each account brought in, the largest first; a press shows that account alone. */
function ByAccount({ parts, total, onPick }: { parts: AccountPart[]; total: number; onPick: (account: string) => void }) {
  const most = Math.max(1, ...parts.map((p) => p.report.hoa));
  return (
    <section className="rounded-xl border border-border-main bg-bg-card p-4">
      <h2 className="mb-2 text-sm font-semibold text-text-primary">Theo tài khoản</h2>
      <ul className="flex flex-col">
        {[...parts]
          .sort((a, b) => b.report.hoa - a.report.hoa)
          .map(({ name, account, report }) => (
            <li key={account}>
              <button
                type="button"
                onClick={() => onPick(account)}
                title={`Xem riêng @${account}`}
                className="-mx-2 grid w-[calc(100%+1rem)] grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto_3.5rem] items-center gap-4 rounded-lg px-2 py-2 text-left text-sm transition-colors cursor-pointer hover:bg-white/[0.03]"
              >
                <span className="truncate font-medium text-text-primary">{name}</span>
                <span className="h-2 rounded-r bg-gold" style={{ width: `${(report.hoa / most) * 100}%` }} />
                <span className="text-right font-semibold tabular-nums text-text-primary">{formatHoa(report.hoa)} hoa</span>
                <span className="text-right tabular-nums text-text-secondary">{percent(report.hoa, total)}</span>
              </button>
            </li>
          ))}
      </ul>
    </section>
  );
}

function Overview({ report, parts }: { report: Report; parts: AccountPart[] }) {
  const best = bestDay(report);
  const missing = missingDays(report);
  const lacking = parts.length > 1 ? parts.filter((p) => missingDays(p.report) > 0).map((p) => `${p.name} ${missingDays(p.report)} ngày`) : [];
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
            {missing} ngày chưa đủ dữ liệu{lacking.length > 0 && ` (${lacking.join(', ')})`}. TTC chỉ giữ thông báo khoảng 7 ngày, ngày nào app
            không kịp đọc thì không lấy lại được.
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
            {row.account && <span className="max-w-32 shrink-0 truncate text-xs font-normal text-purple">@{row.account}</span>}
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
