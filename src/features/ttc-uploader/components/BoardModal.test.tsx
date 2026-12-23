import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BoardContext } from '../board/boardContextDefs';
import type { BoardEngine, BoardSnapshot } from '../board/boardEngine';
import type { HistoryEntry, StorySettings, StoryView } from '../board/types';
import { BoardModal } from './BoardModal';

const openSettings = vi.fn();
vi.mock('@/features/settings/context/SettingsModalContext', () => ({ useSettingsModal: () => ({ openSettings }) }));
const openExternal = vi.fn<(url: string) => Promise<void>>(async () => {});
vi.mock('@/shared/utils/openExternal', () => ({ openExternal: (url: string) => openExternal(url) }));

const HOUR = 3600_000;
const story = (bookId: number, patch: Partial<StoryView> = {}): StoryView => ({
  id: bookId + 100, title: `Truyện ${bookId}`, ttcBookId: bookId, account: 'me', accountStatus: 'ok', status: 'running',
  settings: { initialBatch: 0, perTurn: 1, turnGapMinutes: 725, postWindows: '' } as StorySettings, nextTurnAt: Date.now() + HOUR, lastBoardPostAt: null, ttcLastChapter: 0,
  originalsOnTtc: 10, originalsTotal: 40, partsTotal: 0, partsStale: false, partsSkipped: 0, lastError: null, failCount: 0, crowded: false, ...patch,
});
const entry = (id: number, patch: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id, storyId: 107, storyTitle: 'Truyện 7', at: Date.UTC(2026, 11, 12, 13, 15), kind: 'turn', from: 53, to: 54, ok: true, message: null, ...patch,
});

const engine = {
  refresh: vi.fn<BoardEngine['refresh']>(async () => {}),
  pause: vi.fn<BoardEngine['pause']>(async () => {}),
  resume: vi.fn<BoardEngine['resume']>(async () => {}),
  history: vi.fn<BoardEngine['history']>(async () => []),
  setStoryGap: vi.fn<BoardEngine['setStoryGap']>(async () => {}),
};

function show(patch: Partial<BoardSnapshot> = {}) {
  const onClose = vi.fn();
  const onOpenBook = vi.fn();
  const modal = (next: Partial<BoardSnapshot>) => (
    <BoardContext.Provider
      value={{
        engine: engine as unknown as BoardEngine,
        snapshot: {
          configured: true, stories: [], accounts: [], error: null, keyRefused: false, refreshedAt: 1, activity: null, busyBooks: [], alerts: [], ...next,
        },
      }}
    >
      <BoardModal account="me" onClose={onClose} onOpenBook={onOpenBook} />
    </BoardContext.Provider>
  );
  const { rerender } = render(modal(patch));
  return { onClose, onOpenBook, update: (next: Partial<BoardSnapshot>) => rerender(modal(next)) };
}
const rows = () => screen.queryAllByRole('listitem').map((li) => li.textContent ?? '');
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  engine.history.mockResolvedValue([]);
});

describe('BoardModal', () => {
  it('asks the server as it opens, and shows how far all the stories are together', () => {
    show({ stories: [story(7), story(8, { originalsOnTtc: 5, originalsTotal: 5, status: 'caught_up', nextTurnAt: null })] });
    expect(engine.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText('15/45 chương gốc đã lên TTC')).toBeTruthy();
    expect(screen.getByText(/1 truyện đang chạy · lượt kế: \d\d:\d\d \d\d\/\d\d/)).toBeTruthy();
  });

  it('lists what needs the user first, then what is posted soonest', () => {
    const at = Date.now();
    show({
      stories: [
        story(1, { status: 'caught_up', nextTurnAt: null }),
        story(2, { status: 'paused' }),
        story(3, { nextTurnAt: at + 9 * HOUR }),
        story(4, { nextTurnAt: at + 2 * HOUR }),
        story(5, { status: 'error', lastError: 'HTTP 500' }),
        story(6, { accountStatus: 'needs_login', account: 'phu' }),
      ],
    });
    expect(rows().map((text) => text.slice(0, 8))).toEqual(['Truyện 5', 'Truyện 6', 'Truyện 4', 'Truyện 3', 'Truyện 2', 'Truyện 1']);
    expect(rows()[0]).toContain('HTTP 500');
    expect(rows()[1]).toContain('@phu');
    expect(rows()[1]).toContain('Cần đăng nhập lại');
  });

  it('opens a story of this account only', () => {
    const { onOpenBook } = show({ stories: [story(7), story(8, { account: 'phu' })] });
    expect(button('Truyện 8').disabled).toBe(true);
    fireEvent.click(button('Truyện 7'));
    expect(onOpenBook).toHaveBeenCalledExactlyOnceWith(7);
    fireEvent.click(button('Mở trên web: Truyện 8'));
    expect(openExternal).toHaveBeenCalledWith('https://ttc.vn-converter.org/truyen/108');
  });

  it('pauses and resumes, and tells why it could not at the story', async () => {
    engine.pause.mockRejectedValueOnce(new Error('Server đang bận'));
    show({ stories: [story(7), story(8, { status: 'error' }), story(9, { status: 'caught_up' })] });
    expect(screen.queryByRole('button', { name: /: Truyện 9/ })?.getAttribute('aria-label')).toBe('Mở trên web: Truyện 9');
    await act(async () => fireEvent.click(button('Tạm dừng: Truyện 7')));
    expect(engine.pause).toHaveBeenCalledWith(7);
    expect(rows().find((r) => r.includes('Truyện 7'))).toContain('Server đang bận');
    expect(rows().find((r) => r.includes('Truyện 8'))).not.toContain('Server đang bận');
    await act(async () => fireEvent.click(button('Tạm dừng: Truyện 7')));
    expect(rows().find((r) => r.includes('Truyện 7'))).not.toContain('Server đang bận');
    await act(async () => fireEvent.click(button('Chạy lại: Truyện 8')));
    expect(engine.resume).toHaveBeenCalledWith(8);
  });

  it('holds the buttons of a story with a command at work, and shows its step', () => {
    show({ stories: [story(7), story(8), story(9)], busyBooks: [7, 8], activity: { bookId: 7, text: 'Đang đẩy chương 3/9' } });
    expect(['7', '8', '9'].map((n) => button(`Tạm dừng: Truyện ${n}`).disabled)).toEqual([true, true, false]);
    expect(rows().find((r) => r.includes('Truyện 7'))).toContain('Đang đẩy chương 3/9');
    expect(rows().find((r) => r.includes('Truyện 8'))).toContain('Đang đợi tới lượt');
  });

  it('keeps the last known list when the server cannot be asked, and says so', () => {
    show({ stories: [story(7)], error: 'Không kết nối được server nổi bảng' });
    expect(screen.getByRole('alert').textContent).toMatch(/Không kết nối được.*của lần cập nhật trước/);
    expect(rows()).toHaveLength(1);
  });

  it('leads to the settings without an API key, and offers nothing that needs one', () => {
    const { onClose } = show({ configured: false, stories: [story(7)] });
    expect(screen.queryByRole('button', { name: 'Làm mới' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tạm dừng/ })).toBeNull();
    fireEvent.click(button('Nhập API key'));
    expect(openSettings).toHaveBeenCalledWith(undefined, undefined, 'boardServer');
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Lịch sử đăng'));
    expect(engine.history).not.toHaveBeenCalled();
  });

  it('shows what the server posted, and again after each refresh of the lists', async () => {
    engine.history.mockResolvedValueOnce([
      entry(3, { kind: 'resync', from: 5, to: 5, ok: false, message: 'TTC trả HTTP 500' }),
      entry(2, { kind: 'initial', from: 1, to: 50, message: 'Mới đăng tới chương 50' }),
      entry(1),
    ]);
    const { update } = show();
    expect(engine.history).not.toHaveBeenCalled();
    fireEvent.click(button('Lịch sử đăng'));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rows()).toEqual([
      '20:15 12/12Truyện 7Ghi đè: chương 5 · lỗi: TTC trả HTTP 500',
      '20:15 12/12Truyện 7Đợt đầu: chương 1–50 · Mới đăng tới chương 50',
      '20:15 12/12Truyện 7Lượt đăng: chương 53–54',
    ]);
    update({ refreshedAt: 2 });
    expect(await screen.findByText('Server chưa đăng lần nào.')).toBeTruthy();
    engine.history.mockRejectedValueOnce(new Error('Hết giờ'));
    update({ refreshedAt: 3 });
    expect((await screen.findByRole('alert')).textContent).toBe('Hết giờ');
  });
});

describe('BoardModal: minutes between the stories of an account', () => {
  const account = (username: string, storyGapMinutes = 5) => ({ username, displayName: username, status: 'ok' as const, loggedInAt: 0, expiresAt: 0, storyGapMinutes });
  const box = (username: string) => screen.queryByLabelText<HTMLInputElement>(`Các truyện của @${username} cách nhau (phút)`);

  it('is there for each account with a story, and is saved on demand only', async () => {
    const { update } = show({ stories: [story(7)], accounts: [account('me'), account('khác')] });
    expect(box('khác')).toBeNull();
    fireEvent.change(box('me')!, { target: { value: '12' } });
    expect(engine.setStoryGap).not.toHaveBeenCalled();
    fireEvent.click(button('Lưu'));
    await waitFor(() => expect(engine.setStoryGap.mock.calls).toEqual([['me', 12]]));
    update({ stories: [story(7)], accounts: [account('me', 12)] });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull());
    expect(box('me')!.value).toBe('12');
  });

  it('says why it was not saved and keeps what was typed', async () => {
    engine.setStoryGap.mockRejectedValueOnce(new Error('Server đang bận'));
    show({ stories: [story(7)], accounts: [account('me')] });
    fireEvent.change(box('me')!, { target: { value: '30' } });
    fireEvent.click(button('Lưu'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Server đang bận'));
    expect(box('me')!.value).toBe('30');
  });

  it('warns about the stories that have no room in their hours', () => {
    show({ stories: [story(7, { crowded: true }), story(8, { crowded: true }), story(9)], accounts: [account('me')] });
    expect(screen.getByText(/^2 truyện không đủ chỗ trong khung giờ/)).toBeTruthy();
  });

  it('is not offered while the server takes no commands', () => {
    show({ configured: false, stories: [story(7)], accounts: [account('me')] });
    expect(box('me')).toBeNull();
  });
});
