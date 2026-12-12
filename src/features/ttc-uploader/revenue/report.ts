import { dayCoverage, type DayStats, type Span } from './ledger';
import { addDays, monthOf, shortDate } from './vnTime';

/** Revenue over a range of days, for the "Doanh thu" page: day by day, in all and per story. */

/** How much of a day is counted: a day the app could not sync is not a day without sales. */
export type Completeness = 'full' | 'partial' | 'none';

/** One amount per day of the range. */
export interface Series {
  hoa: number;
  /** Purchases; gifts are not. */
  count: number;
  daily: number[];
  dailyCount: number[];
}

export interface StoryRow extends Series {
  id: string;
  title: string;
  /** Last day of the range with revenue. */
  lastDay: string;
  /** Whose story it is, in a report of several accounts. */
  account?: string;
}

export interface Report extends Series {
  /** Every day of the range, also those without data. */
  keys: string[];
  complete: Completeness[];
  stories: StoryRow[];
}

export function daysBetween(from: string, to: string): string[] {
  const keys: string[] = [];
  for (let key = from; key <= to; key = addDays(key, 1)) keys.push(key);
  return keys;
}

const emptySeries = (length: number): Series => ({ hoa: 0, count: 0, daily: Array(length).fill(0), dailyCount: Array(length).fill(0) });

function add(series: Series, day: number, { hoa, count }: { hoa: number; count: number }) {
  series.hoa += hoa;
  series.count += count;
  series.daily[day] += hoa;
  series.dailyCount[day] += count;
}

export function buildReport(days: Record<string, DayStats>, from: string, to: string, covered: Span[], todayKey: string): Report {
  const keys = daysBetween(from, to);
  const all = emptySeries(keys.length);
  const stories = new Map<string, StoryRow>();
  keys.forEach((key, i) => {
    const day = days[key];
    if (!day) return;
    add(all, i, day);
    for (const [id, stats] of Object.entries(day.stories)) {
      let row = stories.get(id);
      if (!row) stories.set(id, (row = { id, title: stats.title, lastDay: key, ...emptySeries(keys.length) }));
      add(row, i, stats);
      // The days come in order: the last title is the current one.
      row.title = stats.title || row.title;
      row.lastDay = key;
    }
  });
  const complete = keys.map((key): Completeness => {
    const { missing, nothing } = dayCoverage(covered, key, key === todayKey);
    // Purchases found by a sync still at work are shown before their time counts as covered.
    if (nothing) return days[key]?.hoa ? 'partial' : 'none';
    return missing.length > 0 ? 'partial' : 'full';
  });
  return { keys, complete, stories: [...stories.values()], ...all };
}

const addUp = (lists: number[][], length: number) => Array.from({ length }, (_, i) => lists.reduce((sum, list) => sum + list[i], 0));

/**
 * The accounts together, over the same days. A day is complete only when it is for each of them:
 * one that is missing may have sold something.
 */
export function mergeReports(parts: { account: string; report: Report }[]): Report {
  const reports = parts.map((p) => p.report);
  const keys = reports[0]?.keys ?? [];
  return {
    keys,
    hoa: reports.reduce((sum, r) => sum + r.hoa, 0),
    count: reports.reduce((sum, r) => sum + r.count, 0),
    daily: addUp(reports.map((r) => r.daily), keys.length),
    dailyCount: addUp(reports.map((r) => r.dailyCount), keys.length),
    complete: keys.map((_, i) => completenessOf(reports.map((r) => r.complete[i]), { start: 0, end: reports.length })),
    stories: parts.flatMap(({ account, report }) => report.stories.map((story) => ({ ...story, id: `${account}/${story.id}`, account }))),
  };
}

// ─── Range ─────────────────────────────────────────────────

export type Preset = '7d' | '30d' | 'month' | 'lastMonth' | 'all';

export const PRESETS: { value: Preset; label: string }[] = [
  { value: '7d', label: '7 ngày' },
  { value: '30d', label: '30 ngày' },
  { value: 'month', label: 'Tháng này' },
  { value: 'lastMonth', label: 'Tháng trước' },
  { value: 'all', label: 'Tất cả' },
];

export interface Range {
  from: string;
  to: string;
}

/** @param firstKey - the first day the app has any data for */
export function rangeOf(preset: Preset, todayKey: string, firstKey: string): Range {
  const monthStart = `${monthOf(todayKey)}-01`;
  switch (preset) {
    case '7d':
      return { from: addDays(todayKey, -6), to: todayKey };
    case '30d':
      return { from: addDays(todayKey, -29), to: todayKey };
    case 'month':
      return { from: monthStart, to: todayKey };
    case 'lastMonth': {
      const to = addDays(monthStart, -1);
      return { from: `${monthOf(to)}-01`, to };
    }
    case 'all':
      return { from: firstKey < todayKey ? firstKey : todayKey, to: todayKey };
  }
}

// ─── Columns of a chart ────────────────────────────────────

/** Longest ranges that still get a column per day, and per week. */
const MAX_DAYS = 92;
const MAX_WEEKS = 80;

/** Days that share one column: `start` up to, not including, `end` (places in `keys`). */
export interface Bin {
  start: number;
  end: number;
  /** Under the column. */
  short: string;
  /** In the tooltip and the table. */
  label: string;
}

const WEEKDAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

/** "Thứ bảy, 12/12/2026". */
export function longDate(key: string): string {
  return `${WEEKDAYS[new Date(`${key}T00:00:00Z`).getUTCDay()]}, ${shortDate(key)}/${key.slice(0, 4)}`;
}

/** A column per day; per week, then per calendar month, when the range is too long for that. */
export function binsOf(keys: string[]): Bin[] {
  if (keys.length <= MAX_DAYS) return keys.map((key, i) => ({ start: i, end: i + 1, short: shortDate(key), label: longDate(key) }));
  const bins: Bin[] = [];
  if (keys.length <= MAX_WEEKS * 7) {
    // Whole weeks counted back from the last day: only the first one may be shorter.
    for (let end = keys.length; end > 0; end -= 7) {
      const start = Math.max(0, end - 7);
      bins.unshift({ start, end, short: shortDate(keys[start]), label: `${shortDate(keys[start])} – ${shortDate(keys[end - 1])}` });
    }
    return bins;
  }
  keys.forEach((key, i) => {
    const last = bins[bins.length - 1];
    if (last && monthOf(keys[last.start]) === monthOf(key)) last.end = i + 1;
    else bins.push({ start: i, end: i + 1, short: `${key.slice(5, 7)}/${key.slice(2, 4)}`, label: `Tháng ${key.slice(5, 7)}/${key.slice(0, 4)}` });
  });
  return bins;
}

type Slice = Pick<Bin, 'start' | 'end'>;

export const sumOf = (values: number[], { start, end }: Slice) => values.slice(start, end).reduce((sum, v) => sum + v, 0);

/** Days without any data count for nothing, unless all of them are. */
export function completenessOf(complete: Completeness[], { start, end }: Slice): Completeness {
  const part = complete.slice(start, end);
  if (part.every((c) => c === 'none')) return 'none';
  return part.every((c) => c === 'full') ? 'full' : 'partial';
}

export const daysWithData = (complete: Completeness[]) => complete.filter((c) => c !== 'none').length;

/** Average over the days that have data; 0 without any. */
export function dailyAverage(series: Series, complete: Completeness[]): number {
  const days = daysWithData(complete);
  return days > 0 ? Math.round(series.hoa / days) : 0;
}

/** Place of the best day, or -1 without revenue. */
export function bestDay({ daily }: Series): number {
  const max = Math.max(0, ...daily);
  return max > 0 ? daily.indexOf(max) : -1;
}

// ─── Order of the stories ──────────────────────────────────

export type SortKey = 'title' | 'hoa' | 'count' | 'lastDay';
export interface Sort {
  key: SortKey;
  desc: boolean;
}

/** The first press on a column: the largest and latest first, names from A. */
export const firstSort = (key: SortKey): Sort => ({ key, desc: key !== 'title' });

export function sortStories(rows: StoryRow[], { key, desc }: Sort): StoryRow[] {
  const byName = (a: StoryRow, b: StoryRow) => a.title.localeCompare(b.title, 'vi', { numeric: true });
  const compare: Record<SortKey, (a: StoryRow, b: StoryRow) => number> = {
    title: byName,
    hoa: (a, b) => a.hoa - b.hoa,
    count: (a, b) => a.count - b.count,
    lastDay: (a, b) => a.lastDay.localeCompare(b.lastDay),
  };
  return [...rows].sort((a, b) => (desc ? -1 : 1) * compare[key](a, b) || b.hoa - a.hoa || byName(a, b));
}

/** Lower case without marks, so "kiem dao" finds "Kiếm Đạo". */
const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').trim();

export const searchStories = (rows: StoryRow[], keyword: string) => {
  const wanted = plain(keyword);
  return wanted ? rows.filter((row) => plain(row.title).includes(wanted)) : rows;
};
