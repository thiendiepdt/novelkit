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
const skipped = vi.fn<BoardEngine['skipped']>();
const engine = { parts, skipped } as unknown as BoardEngine;
const table = (story: StoryView) => <ServerComparisonTable engine={engine} story={story} account="me" />;
/** Chapter, both titles, both word counts and the verdict of each row. */
const rows = () =>
  within(screen.getByRole('table')).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((c) => c.textContent).join(' | '));
const refreshButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Làm mới' });

beforeEach(() => {
  // jsdom has no layout: the auto-scroll to the first changed row is a no-op here.
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  parts.mockReset();
  skipped.mockReset();
  skipped.mockResolvedValue([]);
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

  it('tells which chapters the server leaves out, and shows them in place', async () => {
    skipped.mockResolvedValue([{ originalNo: 2, title: 'Lời tác giả', wordCount: 120, after: 1 }]);
    render(table(STORY));
    expect(await screen.findByText('Đã bỏ 1 chương dưới 500 chữ, không đăng lên TTC.')).toBeTruthy();
    expect(skipped).toHaveBeenCalledWith(7);
    expect(rows()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Hiện chương đã bỏ' }));
    expect(rows()[1]).toBe('– | - | - | Lời tác giả | 120 | Bỏ · dưới 500 chữ');
    expect(rows()).toHaveLength(4);
    expect(screen.getByText('3 chương trên server')).toBeTruthy();
  });

  it.each([
    ['is too old to have the list', () => skipped.mockResolvedValue(null)],
    ['cannot give the list', () => skipped.mockRejectedValue(new BoardApiError(500, 'internal', 'Lỗi'))],
  ])('compares without a notice when the server %s', async (_name, arrange) => {
    arrange();
    render(table(STORY));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(screen.queryByText(/Đã bỏ/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says that the server has no chapter yet', async () => {
    parts.mockResolvedValue([]);
    render(table(STORY));
    expect(await screen.findByText(/Server chưa có chương nào của truyện này/)).toBeTruthy();
    expect(screen.queryByText(/khớp hết/)).toBeNull();
  });

  it('says that every chapter is left out, rather than to push the folder', async () => {
    parts.mockResolvedValue([]);
    fetchAllChapters.mockResolvedValue([]);
    skipped.mockResolvedValue([{ originalNo: 1, title: 'Lời tác giả', wordCount: 120, after: 0 }]);
    render(table(STORY));
    expect(await screen.findByText(/Mọi chương của truyện này đều dưới 500 chữ/)).toBeTruthy();
    expect(screen.queryByText(/Đẩy folder lên server trước/)).toBeNull();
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
