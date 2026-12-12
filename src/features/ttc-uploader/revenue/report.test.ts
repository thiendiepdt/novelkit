import { describe, expect, it } from 'vitest';
import { emptyDay, type DayStats, type Span } from './ledger';
import {
  bestDay, binsOf, buildReport, completenessOf, dailyAverage, daysBetween, firstSort, longDate, mergeReports, rangeOf, searchStories, sortStories, sumOf,
  type StoryRow,
} from './report';
import { DAY_MS, vnDayStart } from './vnTime';

const day = (stories: Record<string, [title: string, hoa: number, count: number]>): DayStats => ({
  ...emptyDay(),
  hoa: Object.values(stories).reduce((sum, [, hoa]) => sum + hoa, 0),
  count: Object.values(stories).reduce((sum, [, , count]) => sum + count, 0),
  stories: Object.fromEntries(Object.entries(stories).map(([id, [title, hoa, count]]) => [id, { title, hoa, count }])),
});
/** Covers whole days, `to` included. */
const covers = (from: string, to: string): Span => ({ from: vnDayStart(from), to: vnDayStart(to) + DAY_MS });

describe('buildReport', () => {
  const days = {
    '2026-12-01': day({ a: ['Kiếm Đạo', 100, 2], b: ['Vạn Cổ', 50, 1] }),
    '2026-12-03': day({ a: ['Kiếm Đạo (sửa tên)', 300, 4] }),
    '2026-12-09': day({ a: ['Kiếm Đạo', 999, 9] }),
  };

  it('adds up the range day by day, in all and per story, and leaves out what is outside', () => {
    const report = buildReport(days, '2026-12-01', '2026-12-04', [covers('2026-12-01', '2026-12-04')], '2026-12-10');
    expect(report.keys).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
    expect(report).toMatchObject({ hoa: 450, count: 7, daily: [150, 0, 300, 0], dailyCount: [3, 0, 4, 0] });
    expect(report.stories).toEqual([
      { id: 'a', title: 'Kiếm Đạo (sửa tên)', hoa: 400, count: 6, daily: [100, 0, 300, 0], dailyCount: [2, 0, 4, 0], lastDay: '2026-12-03' },
      { id: 'b', title: 'Vạn Cổ', hoa: 50, count: 1, daily: [50, 0, 0, 0], dailyCount: [1, 0, 0, 0], lastDay: '2026-12-01' },
    ]);
  });

  it('tells a day without sales from one it knows nothing or only a part of', () => {
    const covered = [{ from: vnDayStart('2026-12-02') + DAY_MS / 2, to: vnDayStart('2026-12-04') + DAY_MS / 2 }];
    const states = (today: string) => buildReport(days, '2026-12-01', '2026-12-04', covered, today).complete;
    // 01: sales on file without a covered span; 02: from noon; 03: whole; 04: until noon.
    expect(states('2026-12-10')).toEqual(['partial', 'partial', 'full', 'partial']);
    // The day still running is whole up to the last sync.
    expect(states('2026-12-04')).toEqual(['partial', 'partial', 'full', 'full']);
    expect(buildReport({}, '2026-12-01', '2026-12-02', [], '2026-12-10').complete).toEqual(['none', 'none']);
  });

  it('averages over the days it has data for', () => {
    const report = buildReport(days, '2026-12-01', '2026-12-04', [covers('2026-12-01', '2026-12-03')], '2026-12-10');
    expect(report.complete).toEqual(['full', 'full', 'full', 'none']);
    expect(dailyAverage(report, report.complete)).toBe(150);
    expect(dailyAverage(report, ['none', 'none', 'none', 'none'])).toBe(0);
    expect([bestDay(report), bestDay({ hoa: 0, count: 0, daily: [0, 0], dailyCount: [0, 0] })]).toEqual([2, -1]);
  });
});

describe('mergeReports', () => {
  it('adds the accounts up day by day, keeps their stories apart, and wants every account for a whole day', () => {
    const of = (days: Record<string, DayStats>, covered: Span[]) => buildReport(days, '2026-12-01', '2026-12-03', covered, '2026-12-10');
    const a = of({ '2026-12-01': day({ 7: ['Kiếm Đạo', 100, 2] }), '2026-12-03': day({ 7: ['Kiếm Đạo', 50, 1] }) }, [covers('2026-12-02', '2026-12-03')]);
    const b = of({ '2026-12-03': day({ 7: ['Vạn Cổ', 30, 1] }) }, [covers('2026-12-03', '2026-12-03')]);
    const all = mergeReports([{ account: 'a', report: a }, { account: 'b', report: b }]);
    expect(all).toMatchObject({ keys: a.keys, hoa: 180, count: 4, daily: [100, 0, 80], dailyCount: [2, 0, 2], complete: ['partial', 'partial', 'full'] });
    expect(all.stories.map((s) => [s.id, s.account, s.title, s.hoa])).toEqual([['a/7', 'a', 'Kiếm Đạo', 150], ['b/7', 'b', 'Vạn Cổ', 30]]);
  });

  it('knows nothing of a day that no account has', () => {
    const empty = buildReport({}, '2026-12-01', '2026-12-01', [], '2026-12-10');
    expect(mergeReports([{ account: 'a', report: empty }, { account: 'b', report: empty }]).complete).toEqual(['none']);
  });
});

describe('rangeOf', () => {
  it.each([
    ['7d', '2026-12-06', '2026-12-12'],
    ['30d', '2026-11-13', '2026-12-12'],
    ['month', '2026-12-01', '2026-12-12'],
    ['lastMonth', '2026-11-01', '2026-11-30'],
    ['all', '2026-10-28', '2026-12-12'],
  ] as const)('%s', (preset, from, to) => {
    expect(rangeOf(preset, '2026-12-12', '2026-10-28')).toEqual({ from, to });
  });

  it('goes over the turn of the year', () => {
    expect(rangeOf('lastMonth', '2027-01-05', '2026-10-28')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });

  it('is today alone before anything was synced', () => {
    expect(rangeOf('all', '2026-12-12', '2026-12-12')).toEqual({ from: '2026-12-12', to: '2026-12-12' });
  });
});

describe('binsOf', () => {
  it('has a column per day up to three months', () => {
    const bins = binsOf(daysBetween('2026-12-11', '2026-12-12'));
    expect(bins).toEqual([
      { start: 0, end: 1, short: '11/12', label: 'Thứ sáu, 11/12/2026' },
      { start: 1, end: 2, short: '12/12', label: 'Thứ bảy, 12/12/2026' },
    ]);
    expect(binsOf(daysBetween('2026-01-01', '2026-04-02'))).toHaveLength(92);
  });

  it('then one per week, whole up to the last day', () => {
    const keys = daysBetween('2026-01-01', '2026-04-10'); // 100 days
    const bins = binsOf(keys);
    expect(bins).toHaveLength(15);
    expect(bins[0]).toMatchObject({ start: 0, end: 2, label: '01/01 – 02/01' });
    expect(bins[14]).toMatchObject({ start: 93, end: 100, label: '04/04 – 10/04' });
  });

  it('then one per calendar month; no day is lost or counted twice', () => {
    const keys = daysBetween('2025-01-15', '2026-12-12');
    const bins = binsOf(keys);
    expect(bins).toHaveLength(24);
    expect(bins[0]).toMatchObject({ short: '01/25', label: 'Tháng 01/2025' });
    expect(bins.reduce((sum, bin) => sum + sumOf(keys.map(() => 1), bin), 0)).toBe(keys.length);
  });

  it('is as complete as its days are together', () => {
    const bin = { start: 0, end: 3, short: '', label: '' };
    expect(completenessOf(['full', 'full', 'full'], bin)).toBe('full');
    expect(completenessOf(['none', 'full', 'full'], bin)).toBe('partial');
    expect(completenessOf(['none', 'none', 'none'], bin)).toBe('none');
  });

  it('names the day of the week', () => {
    expect(longDate('2026-12-13')).toBe('Chủ nhật, 13/12/2026');
  });
});

describe('the order of the stories', () => {
  const row = (title: string, hoa: number, count: number, lastDay: string) => ({ id: title, title, hoa, count, lastDay, daily: [], dailyCount: [] }) as StoryRow;
  const rows = [row('Đại Đạo', 50, 9, '2026-12-03'), row('Kiếm Đạo', 300, 2, '2026-12-01'), row('Ánh Trăng', 50, 5, '2026-12-05')];
  const order = (...args: Parameters<typeof firstSort>) => sortStories(rows, firstSort(...args)).map((r) => r.title);

  it('starts with the largest, the latest, and names from A', () => {
    expect(order('hoa')).toEqual(['Kiếm Đạo', 'Ánh Trăng', 'Đại Đạo']);
    expect(order('count')).toEqual(['Đại Đạo', 'Ánh Trăng', 'Kiếm Đạo']);
    expect(order('lastDay')).toEqual(['Ánh Trăng', 'Đại Đạo', 'Kiếm Đạo']);
    expect(order('title')).toEqual(['Ánh Trăng', 'Đại Đạo', 'Kiếm Đạo']);
    expect(sortStories(rows, { key: 'hoa', desc: false }).map((r) => r.hoa)).toEqual([50, 50, 300]);
  });

  it('finds a title typed without marks', () => {
    expect(searchStories(rows, ' dai dao ').map((r) => r.title)).toEqual(['Đại Đạo']);
    expect(searchStories(rows, 'KIẾM')).toHaveLength(1);
    expect(searchStories(rows, '  ')).toHaveLength(3);
  });
});
