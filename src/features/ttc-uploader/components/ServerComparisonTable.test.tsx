import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BoardEngine } from '../board/boardEngine';
import { BoardApiError, type StoryPart, type StoryView } from '../board/types';
import type { TtcChapter } from '../types';
import { ServerComparisonTable } from './ServerComparisonTable';

const fetchAllChapters = vi.fn<(bookId: number, account?: string) => Promise<TtcChapter[]>>();
vi.mock('../utils/ttcLists', () => ({ fetchAllChapters: (bookId: number, account?: string) => fetchAllChapters(bookId, account) }));

const part = (index: number, title = `Chương ${index}`): StoryPart => ({ index, title, wordCount: 1000 });
const onTtc = (n: number, title = `Chương ${n}`) => ({ chapterNumber: n, title, wordCount: 1000 }) as TtcChapter;
const STORY = {
  id: 107, ttcBookId: 7, status: 'running', accountStatus: 'ok', settings: { perTurn: 1 }, ttcLastChapter: 2, originalsTotal: 3, partsTotal: 3,
  partsStale: false, lastBoardPostAt: null,
} as StoryView;

const parts = vi.fn<BoardEngine['parts']>();
const engine = { parts } as unknown as BoardEngine;
const table = (story: StoryView) => <ServerComparisonTable engine={engine} story={story} account="me" />;
/** Chapter, both titles, both word counts and the verdict of each row. */
const rows = () =>
  within(screen.getByRole('table')).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((c) => c.textContent).join(' | '));
const refreshButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Làm mới' });

beforeEach(() => {
  // jsdom has no layout: the auto-scroll to the first changed row is a no-op here.
  Element.prototype.scrollIntoView = vi.fn();
  parts.mockReset();
  fetchAllChapters.mockReset();
  parts.mockResolvedValue([part(1), part(2, 'Chương 2 (sửa)'), part(3)]);
  fetchAllChapters.mockResolvedValue([onTtc(1), onTtc(2)]);
});

describe('ServerComparisonTable', () => {
  it('puts the chapters of the server next to those of TTC, read with the account of the story', async () => {
    render(table(STORY));
    expect(screen.getByText('Đang tải danh sách chương từ server và TTC...')).toBeTruthy();
    expect(refreshButton().disabled).toBe(true);
    await waitFor(() => expect(rows()).toHaveLength(3));
    const words = (1000).toLocaleString();
    expect(rows()).toEqual([
      `1 | Chương 1 | ${words} | Chương 1 | ${words} | Khớp`,
      `2 | Chương 2 | ${words} | Chương 2 (sửa) | ${words} | Khác nhau`,
      `3 | - | - | Chương 3 | ${words} | Chưa lên TTC`,
    ]);
    expect(screen.getByText('3 chương trên server')).toBeTruthy();
    expect(screen.getByText('2 chương TTC')).toBeTruthy();
    expect(screen.getByText(/server ghi đè chương 2 trên TTC/)).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Tên (Server)' })).toBeTruthy();
    expect(parts).toHaveBeenCalledWith(7);
    expect(fetchAllChapters).toHaveBeenCalledWith(7, 'me');
  });

  it('never takes a list that could not be read for an empty one', async () => {
    fetchAllChapters.mockRejectedValueOnce('TTC không trả lời');
    render(table(STORY));
    expect((await screen.findByRole('alert')).textContent).toContain('TTC không trả lời');
    expect(screen.getByText('Chưa tải được danh sách chương.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();

    fireEvent.click(refreshButton());
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps what was read when a refresh fails, and says why', async () => {
    render(table(STORY));
    await waitFor(() => expect(rows()).toHaveLength(3));
    parts.mockRejectedValueOnce(new BoardApiError(0, 'network', 'Không kết nối được server nổi bảng'));
    fireEvent.click(refreshButton());
    expect((await screen.findByRole('alert')).textContent).toContain('Không kết nối được server nổi bảng');
    expect(rows()).toHaveLength(3);
    expect(refreshButton().disabled).toBe(false);
  });

  it('says that the server has no chapter yet', async () => {
    parts.mockResolvedValue([]);
    render(table(STORY));
    expect(await screen.findByText(/Server chưa có chương nào của truyện này/)).toBeTruthy();
    expect(screen.queryByText(/khớp hết/)).toBeNull();
  });

  it('reads again when the server posted or got other settings, not at every refresh of the lists', async () => {
    const { rerender } = render(table(STORY));
    await waitFor(() => expect(rows()).toHaveLength(3));
    rerender(table({ ...STORY, settings: { ...STORY.settings }, nextTurnAt: 5 }));
    await act(() => Promise.resolve());
    expect(parts).toHaveBeenCalledTimes(1);

    parts.mockResolvedValue([part(1), part(2), part(3)]);
    fetchAllChapters.mockResolvedValue([onTtc(1), onTtc(2), onTtc(3)]);
    rerender(table({ ...STORY, ttcLastChapter: 3 }));
    await waitFor(() => expect(screen.getByText(/TTC khớp hết với server/)).toBeTruthy());
    rerender(table({ ...STORY, ttcLastChapter: 3, settings: { ...STORY.settings, maxWords: 900 } }));
    await act(() => Promise.resolve());
    expect(parts).toHaveBeenCalledTimes(3);
  });

  it('shows the latest reading, whatever order the answers come in', async () => {
    let late!: (value: StoryPart[]) => void;
    parts.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    const { rerender } = render(table(STORY));
    parts.mockResolvedValueOnce([part(1)]);
    rerender(table({ ...STORY, partsTotal: 1 }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    await act(async () => late([part(1), part(2), part(3)]));
    expect(rows()).toHaveLength(1);
  });
});
