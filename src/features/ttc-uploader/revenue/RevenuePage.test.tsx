import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { emptyDay, type DayStats } from './ledger';
import { RevenueContext } from './revenueContextDefs';
import type { RevenueEngine, RevenueSnapshot } from './revenueEngine';
import type { AccountRevenue } from './revenueEngines';
import RevenuePage from './RevenuePage';
import { addDays, DAY_MS, vnDayStart } from './vnTime';

let desktop = true;
vi.mock('@/shared/utils/platform', () => ({ isTauri: () => desktop }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const TODAY = '2026-12-12';
const day = (stories: Record<string, [title: string, hoa: number, count: number]>): DayStats => ({
  ...emptyDay(),
  hoa: Object.values(stories).reduce((sum, [, hoa]) => sum + hoa, 0),
  count: Object.values(stories).reduce((sum, [, , count]) => sum + count, 0),
  stories: Object.fromEntries(Object.entries(stories).map(([id, [title, hoa, count]]) => [id, { title, hoa, count }])),
});
const DAYS: Record<string, DayStats> = {
  '2026-11-20': day({ c: ['Long Tàng', 700, 7] }),
  '2026-12-11': day({ a: ['Kiếm Đạo', 100, 5], b: ['Vạn Cổ', 400, 1] }),
};
const TODAY_STATS = day({ a: ['Kiếm Đạo', 50, 1] });

const loadDays = vi.fn<RevenueEngine['loadDays']>();
const refresh = vi.fn(async () => {});
const refreshIfOld = vi.fn();
const engine = (account = 'me', own: Partial<RevenueEngine> = {}) =>
  ({ account, loadDays, refresh, refreshIfOld, ...own }) as unknown as RevenueEngine;
const snapshot = (patch: Partial<RevenueSnapshot> = {}): RevenueSnapshot => ({
  account: 'me', todayKey: TODAY, today: TODAY_STATS, days: {}, syncing: false, error: null, lastSyncAt: 1,
  covered: [{ from: vnDayStart('2026-11-18'), to: vnDayStart(TODAY) + DAY_MS / 2 }],
  ...patch,
});

/** The accounts of the app, the first one active. `engines` is kept by the caller, as the store does. */
const pageOf = (engines: RevenueEngine[], accounts: AccountRevenue[]) => (
  <MemoryRouter>
    <RevenueContext.Provider value={{ engine: engines[0] ?? null, snapshot: accounts[0]?.snapshot ?? null, accounts, engines }}>
      <RevenuePage />
    </RevenueContext.Provider>
  </MemoryRouter>
);
const enginesOf = new WeakMap<RevenueEngine, RevenueEngine[]>();
/** One account. */
const page = (value: { engine: RevenueEngine | null; snapshot: RevenueSnapshot | null }) => {
  if (!value.engine || !value.snapshot) return pageOf([], []);
  if (!enginesOf.has(value.engine)) enginesOf.set(value.engine, [value.engine]);
  return pageOf(enginesOf.get(value.engine)!, [{ name: 'Tôi', engine: value.engine, snapshot: value.snapshot }]);
};
async function open(patch: Partial<RevenueSnapshot> = {}) {
  const me = engine();
  const { rerender } = render(page({ engine: me, snapshot: snapshot(patch) }));
  await screen.findByRole('heading', { name: 'Theo truyện' });
  return { update: (next: Partial<RevenueSnapshot>) => rerender(page({ engine: me, snapshot: snapshot(next) })) };
}

const stories = () => screen.queryAllByRole('button', { expanded: false }).concat(screen.queryAllByRole('button', { expanded: true })).map((b) => b.textContent);
const cellsOf = (title: string) => within(screen.getByRole('button', { name: title }).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  desktop = true;
  loadDays.mockReset();
  loadDays.mockImplementation(async (from, to) => Object.fromEntries(Object.entries(DAYS).filter(([key]) => key >= from && key <= to)));
  refresh.mockClear();
  refreshIfOld.mockClear();
});

describe('RevenuePage', () => {
  it('says what it needs on the web and without an account', () => {
    desktop = false;
    const { unmount } = render(page({ engine: null, snapshot: null }));
    expect(screen.getByText(/chỉ có trên bản desktop/)).toBeTruthy();
    unmount();
    desktop = true;
    render(page({ engine: null, snapshot: null }));
    expect(screen.getByRole('link', { name: 'TTC Uploader' }).getAttribute('href')).toBe('/ttc-uploader');
  });

  it('opens on the last 30 days with the best story first, today included', async () => {
    await open();
    expect(loadDays).toHaveBeenLastCalledWith('2026-11-13', TODAY);
    expect(stories()).toEqual(['Long Tàng', 'Vạn Cổ', 'Kiếm Đạo']);
    expect(screen.getByText('1.250 hoa')).toBeTruthy();
    expect(cellsOf('Kiếm Đạo')).toEqual(['3', 'Kiếm Đạo', '', '150', '12%', '6', '12/12']);
  });

  it('sorts by a column, and the other way at the second press', async () => {
    await open();
    press('Lượt mua');
    expect(stories()).toEqual(['Long Tàng', 'Kiếm Đạo', 'Vạn Cổ']);
    expect(screen.getByRole('columnheader', { name: 'Lượt mua' }).getAttribute('aria-sort')).toBe('descending');
    press('Lượt mua');
    expect(stories()).toEqual(['Vạn Cổ', 'Kiếm Đạo', 'Long Tàng']);
    press('Truyện');
    expect(stories()).toEqual(['Kiếm Đạo', 'Long Tàng', 'Vạn Cổ']);
  });

  it('shows the chart of each story that is pressed, until pressed again', async () => {
    await open();
    const chart = (title: string) => screen.queryByRole('img', { name: new RegExp(`Biểu đồ doanh thu: ${title}`) });
    expect(chart('Kiếm Đạo')).toBeNull();
    press('Kiếm Đạo');
    press('Vạn Cổ');
    expect(chart('Kiếm Đạo')!.getAttribute('aria-label')).toContain('tổng 150 hoa');
    expect(chart('Vạn Cổ')).not.toBeNull();
    press('Kiếm Đạo');
    expect([chart('Kiếm Đạo'), chart('Vạn Cổ') === null]).toEqual([null, false]);
  });

  it('gives the numbers of a chart as a table too', async () => {
    await open();
    press('Kiếm Đạo');
    const buttons = screen.getAllByRole('button', { name: 'Xem bảng số' });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    const rows = within(screen.getByRole('table', { name: 'Doanh thu theo thời gian: Kiếm Đạo' })).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows).toHaveLength(30);
    expect(rows.slice(0, 3)).toEqual(['Thứ bảy, 12/12/2026501', 'Thứ sáu, 11/12/20261005', 'Thứ năm, 10/12/202600']);
    // 13–17/11 are before the app had any data.
    expect(rows[29]).toBe('Thứ sáu, 13/11/2026 · chưa có dữ liệu––');
  });

  it('does not let a day without data pass for a day without sales', async () => {
    await open();
    expect(screen.getByText(/^5 ngày chưa đủ dữ liệu/)).toBeTruthy();
    const columns = [...screen.getByRole('img', { name: /tất cả truyện/ }).querySelectorAll('[data-state]')].map((el) => el.getAttribute('data-state'));
    expect(columns.slice(0, 6)).toEqual(['none', 'none', 'none', 'none', 'none', 'full']);
    expect(screen.getByText('tính trên 25 ngày có dữ liệu')).toBeTruthy();
  });

  it('changes everything with the range: a preset, or two dates that cannot cross', async () => {
    await open();
    press('7 ngày');
    await waitFor(() => expect(stories()).toEqual(['Vạn Cổ', 'Kiếm Đạo']));
    press('Tất cả');
    await waitFor(() => expect(loadDays).toHaveBeenLastCalledWith('2026-11-18', TODAY));
    const from = screen.getByLabelText<HTMLInputElement>('Từ ngày');
    const to = screen.getByLabelText<HTMLInputElement>('Đến ngày');
    fireEvent.change(to, { target: { value: '2026-11-25' } });
    await waitFor(() => expect(stories()).toEqual(['Long Tàng']));
    expect(screen.getByRole('button', { name: 'Tất cả' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.change(from, { target: { value: '2026-12-11' } });
    expect([from.value, to.value]).toEqual(['2026-12-11', '2026-12-11']);
  });

  it('keeps the figures of the last range until the new ones are read', async () => {
    await open();
    let answer!: (days: Record<string, DayStats>) => void;
    loadDays.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    press('Tháng trước');
    expect(stories()).toEqual(['Long Tàng', 'Vạn Cổ', 'Kiếm Đạo']);
    await act(async () => answer({ '2026-11-20': DAYS['2026-11-20'] }));
    expect(stories()).toEqual(['Long Tàng']);
  });

  it('finds a story, and says when there is none', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Tìm truyện'), { target: { value: 'kiem' } });
    expect(stories()).toEqual(['Kiếm Đạo']);
    fireEvent.change(screen.getByLabelText('Tìm truyện'), { target: { value: 'xyz' } });
    expect(screen.getByText('Không tìm thấy truyện nào cho “xyz”.')).toBeTruthy();
  });

  it('follows today while a sync reads, and reads the files again after it', async () => {
    const { update } = await open();
    expect(loadDays).toHaveBeenCalledTimes(1);
    update({ today: day({ a: ['Kiếm Đạo', 900, 9] }), syncing: true });
    expect(stories()).toEqual(['Kiếm Đạo', 'Long Tàng', 'Vạn Cổ']);
    expect(loadDays).toHaveBeenCalledTimes(1);
    update({ lastSyncAt: 2 });
    await waitFor(() => expect(loadDays).toHaveBeenCalledTimes(2));
  });

  it('never shows the figures of another account', async () => {
    const { rerender } = render(page({ engine: engine(), snapshot: snapshot() }));
    await screen.findByRole('heading', { name: 'Theo truyện' });
    loadDays.mockReturnValueOnce(new Promise(() => {}));
    rerender(page({ engine: engine('phu'), snapshot: snapshot({ account: 'phu' }) }));
    expect(screen.getByText('@phu')).toBeTruthy();
    expect(stories()).toEqual([]);
  });

  it('says that the files could not be read', async () => {
    loadDays.mockRejectedValueOnce('Không mở được file');
    render(page({ engine: engine(), snapshot: snapshot() }));
    expect((await screen.findByRole('alert')).textContent).toContain('Không mở được file');
  });

  it('reads a long range by week', async () => {
    await open({ covered: [{ from: vnDayStart(addDays(TODAY, -199)), to: vnDayStart(TODAY) + DAY_MS / 2 }] });
    press('Tất cả');
    await waitFor(() =>
      expect(screen.getByRole('img', { name: /tất cả truyện/ }).querySelectorAll('[data-state]')).toHaveLength(Math.ceil(200 / 7)),
    );
  });
});

describe('RevenuePage with several accounts', () => {
  const PHU: Record<string, DayStats> = { '2026-12-11': day({ a: ['Đại Đạo', 1000, 10] }) };
  const mine = engine('me');
  const other = engine('phu', { loadDays: async () => PHU });
  const engines = [mine, other];
  const both = (patch: Partial<RevenueSnapshot> = {}): AccountRevenue[] => [
    { name: 'Thương Hải', engine: mine, snapshot: snapshot() },
    {
      name: 'Nick Phụ', engine: other,
      // Known since 10/12 only, and nothing sold today.
      snapshot: snapshot({ account: 'phu', today: emptyDay(), covered: [{ from: vnDayStart('2026-12-10'), to: vnDayStart(TODAY) + DAY_MS / 2 }], ...patch }),
    },
  ];
  const openBoth = async (patch?: Partial<RevenueSnapshot>) => {
    const { rerender } = render(pageOf(engines, both(patch)));
    await screen.findByRole('heading', { name: 'Theo truyện' });
    return { show: (accounts: AccountRevenue[], of = engines) => rerender(pageOf(of, accounts)) };
  };
  const pressed = () => within(screen.getByRole('group', { name: 'Tài khoản' })).getByRole('button', { pressed: true }).textContent;

  it('offers no choice of account when there is only one', async () => {
    await open();
    expect(screen.queryByRole('group', { name: 'Tài khoản' })).toBeNull();
  });

  it('opens on the active account and switches to another, over the same days', async () => {
    await openBoth();
    expect(pressed()).toBe('Thương Hải');
    press('7 ngày');
    await waitFor(() => expect(stories()).toEqual(['Vạn Cổ', 'Kiếm Đạo']));
    press('Nick Phụ');
    await waitFor(() => expect(stories()).toEqual(['Đại Đạo']));
    expect(screen.getByText('@phu')).toBeTruthy();
    expect(screen.getByRole('button', { name: '7 ngày' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('heading', { name: 'Theo tài khoản' })).toBeNull();
  });

  it('adds all the accounts up, says whose each story is, and leads to one account', async () => {
    await openBoth();
    press('Tất cả tài khoản');
    await screen.findByRole('heading', { name: 'Theo tài khoản' });
    expect(screen.getByText('2.250 hoa')).toBeTruthy();
    expect(stories()).toEqual(['Đại Đạo@phu', 'Long Tàng@me', 'Vạn Cổ@me', 'Kiếm Đạo@me']);
    const accounts = screen.getAllByTitle(/^Xem riêng/).map((b) => b.textContent);
    expect(accounts).toEqual(['Thương Hải1.250 hoa55,6%', 'Nick Phụ1.000 hoa44,4%']);
    // Nothing is known of the second account before 10/12.
    expect(screen.getByText(/^27 ngày chưa đủ dữ liệu \(Thương Hải 5 ngày, Nick Phụ 27 ngày\)/)).toBeTruthy();

    fireEvent.click(screen.getByTitle('Xem riêng @phu'));
    await waitFor(() => expect(stories()).toEqual(['Đại Đạo']));
    expect(pressed()).toBe('Nick Phụ');
  });

  it('says which account could not be synced, and still shows what it has', async () => {
    await openBoth({ error: 'Phiên đăng nhập TTC của phu đã hết hạn' });
    expect(screen.queryByText(/Chưa đồng bộ được/)).toBeNull();
    press('Tất cả tài khoản');
    await screen.findByRole('heading', { name: 'Theo tài khoản' });
    expect(screen.getByText(/Chưa đồng bộ được Nick Phụ: Phiên đăng nhập TTC của phu đã hết hạn/)).toBeTruthy();
    expect(stories()).toHaveLength(4);
  });

  it('brings the shown accounts up to date, and syncs them all at a press', async () => {
    await openBoth();
    expect(refreshIfOld).toHaveBeenCalledTimes(1);
    press('Tất cả tài khoản');
    await screen.findByRole('heading', { name: 'Theo tài khoản' });
    expect(refreshIfOld).toHaveBeenCalledTimes(3);
    press('Làm mới');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('goes back to the active account when the one shown is logged out', async () => {
    const { show } = await openBoth();
    press('Nick Phụ');
    await waitFor(() => expect(stories()).toEqual(['Đại Đạo']));
    show(both().slice(0, 1), [mine]);
    await waitFor(() => expect(stories()).toEqual(['Long Tàng', 'Vạn Cổ', 'Kiếm Đạo']));
    expect(screen.getByText('@me')).toBeTruthy();
  });
});
