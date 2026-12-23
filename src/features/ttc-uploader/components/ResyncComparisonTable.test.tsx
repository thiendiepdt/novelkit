import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { ResyncComparisonTable } from './ResyncComparisonTable';
import type { ParsedChapter, TtcChapter } from '../types';

const local = (index: number, title = `Chương ${index}`): ParsedChapter => ({
  index,
  title,
  content: '',
  word_count: 1000,
  file_name: 'local_folder',
});
const remote = (chapterNumber: number): TtcChapter => ({
  chapterNumber,
  title: `Chương ${chapterNumber}`,
  wordCount: 1000,
  views: 0,
  status: null,
  chapter_price: 0,
  last_chap_updated: null,
});
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const NOTICE = 'Đã bỏ 1 chương dưới 500 chữ, không đăng lên TTC.';
const AUTHOR = { title: 'Lời tác giả', word_count: 120, after: 1 };
const show = () => fireEvent.click(screen.getByRole('button', { name: 'Hiện chương đã bỏ' }));
const hide = () => fireEvent.click(screen.getByRole('button', { name: 'Ẩn chương đã bỏ' }));
/** The cells of each row of the table. */
const cells = () =>
  within(screen.getByRole('table')).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((c) => c.textContent));
const localTitles = () => cells().map((c) => c[3]);

describe('ResyncComparisonTable', () => {
  beforeAll(() => {
    // jsdom has no layout: the auto-scroll to the first changed row is a no-op here.
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('recommends appending when only new chapters exist', () => {
    const onAutoSelectMode = vi.fn();
    render(
      <ResyncComparisonTable
        localChapters={range(1, 5).map(i => local(i))}
        remoteChapters={range(1, 3).map(remote)}
        onAutoSelectMode={onAutoSelectMode}
      />,
    );
    expect(screen.getByText(/Đề xuất: Tiếp nối \(Append\) để thêm 2 chương mới/)).toBeTruthy();
  });

  it('opens on the page of the first changed chapter and recommends a range from it', () => {
    const localChapters = range(1, 150).map(i => local(i, i === 120 ? 'Chương 120 (sửa)' : `Chương ${i}`));
    render(
      <ResyncComparisonTable localChapters={localChapters} remoteChapters={range(1, 150).map(remote)} onAutoSelectMode={vi.fn()} />,
    );
    expect(screen.getByText(/Phát hiện thay đổi từ chương 120/)).toBeTruthy();
    // 100 rows per page: chapter 120 is on the second page.
    expect(screen.getByText(/Hiện 101–150 \/ 150/)).toBeTruthy();
  });

  it('starts on the first page when everything matches', () => {
    render(
      <ResyncComparisonTable
        localChapters={range(1, 150).map(i => local(i))}
        remoteChapters={range(1, 150).map(remote)}
        onAutoSelectMode={vi.fn()}
      />,
    );
    expect(screen.getByText(/Mọi chương đều khớp/)).toBeTruthy();
    expect(screen.getByText(/Hiện 1–100 \/ 150/)).toBeTruthy();
  });

  it('goes to the first and the last page', () => {
    render(
      <ResyncComparisonTable localChapters={range(1, 546).map(i => local(i))} remoteChapters={range(1, 546).map(remote)} onAutoSelectMode={vi.fn()} />,
    );
    const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
    expect(button('Đầu').disabled).toBe(true);
    fireEvent.click(button('Cuối'));
    expect(screen.getByText('Hiện 501–546 / 546')).toBeTruthy();
    expect(localTitles()[45]).toBe('Chương 546');
    expect(button('Cuối').disabled).toBe(true);
    fireEvent.click(button('Đầu'));
    expect(screen.getByText('Hiện 1–100 / 546')).toBeTruthy();
    expect(localTitles()[0]).toBe('Chương 1');
  });

  it('passes the recommended range to the parent', () => {
    const onAutoSelectMode = vi.fn();
    render(
      <ResyncComparisonTable
        localChapters={[local(1), local(2, 'Khác'), local(3)]}
        remoteChapters={range(1, 3).map(remote)}
        onAutoSelectMode={onAutoSelectMode}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Áp dụng|Chọn|Dùng/ }));
    expect(onAutoSelectMode).toHaveBeenCalledWith('range', 2, 3);
  });

  describe('left-out chapters', () => {
    beforeEach(() => localStorage.clear());

    const table = (skipped = [AUTHOR], localChapters = range(1, 3).map(i => local(i)), remoteChapters = range(1, 3).map(remote)) => (
      <ResyncComparisonTable
        localChapters={localChapters}
        remoteChapters={remoteChapters}
        skipped={skipped}
        onAutoSelectMode={vi.fn()}
      />
    );

    it('tells how many chapters were left out', () => {
      render(table());
      expect(screen.getByText(NOTICE)).toBeTruthy();
      expect(screen.queryByText('Lời tác giả')).toBeNull();
      expect(screen.getByText(/Mọi chương đều khớp. Không cần cập nhật./)).toBeTruthy();
      expect(screen.getByText('3 chương trong máy')).toBeTruthy();
    });

    it('shows the left-out rows in place, then hides them', () => {
      render(table());
      show();
      expect(localTitles()).toEqual(['Chương 1', 'Lời tác giả', 'Chương 2', 'Chương 3']);
      expect(cells()[1]).toEqual(['–', '-', '-', 'Lời tác giả', '120', 'Bỏ · dưới 500 chữ']);
      expect(screen.getByText('3 chương trong máy')).toBeTruthy();
      expect(screen.getByText(/Mọi chương đều khớp/)).toBeTruthy();
      hide();
      expect(localTitles()).toEqual(['Chương 1', 'Chương 2', 'Chương 3']);
    });

    it('remembers the choice', () => {
      const { unmount } = render(table());
      show();
      unmount();
      render(table());
      expect(screen.getByText('Lời tác giả')).toBeTruthy();
    });

    it('no notice without left-out chapters', () => {
      render(table([]));
      expect(screen.queryByText(/Đã bỏ/)).toBeNull();
      expect(screen.queryByRole('button', { name: /chương đã bỏ/ })).toBeNull();
    });

    it('pages count the shown rows', () => {
      const all = range(1, 100).map(i => local(i));
      const skipped = [{ ...AUTHOR, after: 50 }];
      const { rerender } = render(table(skipped, all, range(1, 100).map(remote)));
      expect(screen.queryByText(/Hiện 1–100/)).toBeNull();
      show();
      expect(screen.getByText('Hiện 1–100 / 101')).toBeTruthy();

      // Chapter 100 changed: its shown row is the 101st, on the second page.
      const changed = range(1, 100).map(i => local(i, i === 100 ? 'Chương 100 (sửa)' : `Chương ${i}`));
      rerender(table(skipped, changed, range(1, 100).map(remote)));
      expect(screen.getByText('Hiện 101–101 / 101')).toBeTruthy();
      expect(localTitles()).toEqual(['Chương 100 (sửa)']);

      hide();
      expect(screen.queryByText(/Hiện \d/)).toBeNull();
      expect(localTitles()).toHaveLength(100);

      // Showing them again does not jump to the changed chapter.
      show();
      expect(screen.getByText('Hiện 1–100 / 101')).toBeTruthy();
    });

    it('hiding does not scroll to the changed chapter again; a new comparison still does', () => {
      vi.useFakeTimers();
      try {
        const scroll = vi.fn();
        Element.prototype.scrollIntoView = scroll;
        const afterDelay = () => act(() => void vi.advanceTimersByTime(500));
        const changedAt = (n: number) => range(1, 100).map(i => local(i, i === n ? `Chương ${i} (sửa)` : `Chương ${i}`));
        const skipped = [{ ...AUTHOR, after: 50 }];
        localStorage.setItem('nk_ttc_show_skipped_short', 'true');

        const { rerender } = render(table(skipped, changedAt(100), range(1, 100).map(remote)));
        afterDelay();
        expect(scroll).toHaveBeenCalledTimes(1);

        // Chapter 100 is on the page hiding clamps to.
        hide();
        afterDelay();
        expect(scroll).toHaveBeenCalledTimes(1);

        rerender(table(skipped, changedAt(30), range(1, 100).map(remote)));
        afterDelay();
        expect(scroll).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('shows left-out rows when the folder has no other chapter', () => {
      render(table([{ ...AUTHOR, after: 0 }, { ...AUTHOR, title: 'Thông báo', after: 0 }], [], []));
      expect(screen.getByText(/Mọi chương trong folder đều dưới 500 chữ/)).toBeTruthy();
      expect(screen.queryByText(/Vui lòng chọn Folder/)).toBeNull();
      show();
      expect(localTitles()).toEqual(['Lời tác giả', 'Thông báo']);
      expect(screen.queryByText(/Mọi chương trong folder đều dưới 500 chữ/)).toBeNull();
    });

    it('asks for a folder when there is none', () => {
      render(table([], [], []));
      expect(screen.getByText(/Vui lòng chọn Folder/)).toBeTruthy();
    });

    it('puts them right with a TTC offset, several in a row, and after the last chapter', () => {
      const note = (title: string, after: number) => ({ title, word_count: 120, after });
      const skipped = [note('Mở đầu', 10), note('Ghi chú 1', 11), note('Ghi chú 2', 11), note('Lời kết', 12)];
      render(table(skipped, [local(11), local(12)], range(1, 12).map(remote)));
      show();
      expect(localTitles()).toEqual(['Mở đầu', 'Chương 11', 'Ghi chú 1', 'Ghi chú 2', 'Chương 12', 'Lời kết']);
      expect(cells().map((c) => c[0])).toEqual(['–', '11', '–', '–', '12', '–']);
    });
  });
});
