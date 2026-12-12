import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SyncScanModal } from './SyncScanModal';
import type { SyncRow, SyncRowState } from '../hooks/useSyncScan';
import type { TtcStory, UploadOptions } from '../types';

const h = vi.hoisted(() => ({
  rows: [] as SyncRow[],
  enqueue: vi.fn((ids: number[]) => ({ uploads: ids.length, pushes: 0, locked: 0 })),
  runScan: vi.fn(),
  serverJobs: {} as Record<number, { status: 'pending' | 'uploading' | 'done' | 'error'; error?: string; rescan?: true }>,
}));
vi.mock('../hooks/useSyncScan', () => ({
  useSyncScan: () => ({
    rows: h.rows,
    loadingBooks: false,
    checking: false,
    checkedCount: h.rows.length,
    noFolderCount: 0,
    error: null,
    jobIds: {},
    serverJobs: h.serverJobs,
    runScan: h.runScan,
    enqueue: h.enqueue,
  }),
}));
vi.mock('@/shared/context/UploadQueueContext', () => ({ useUploadQueueContext: () => ({ jobs: [] }) }));

const options = (count: number) => ({ chapters: Array.from({ length: count }, () => ({})) }) as unknown as UploadOptions;
const row = (id: number, state: SyncRowState): SyncRow => ({
  book: { id, title: `Truyện ${id}`, total_chapters: 10 } as TtcStory,
  state,
});

describe('SyncScanModal', () => {
  beforeAll(() => {
    // jsdom has no layout: the list scrolls to the top on a tab change.
    Element.prototype.scrollTo = vi.fn();
  });

  beforeEach(() => {
    localStorage.clear();
    h.enqueue.mockClear();
    h.enqueue.mockImplementation((ids: number[]) => ({ uploads: ids.length, pushes: 0, locked: 0 }));
    h.serverJobs = {};
    h.rows = [
      row(1, { kind: 'new', options: options(2), from: 11, to: 12 }),
      row(2, { kind: 'changed', options: options(3), fromIndex: 8, toIndex: 10, newCount: 0, firstDiff: { local: 'a', remote: 'b' } }),
      row(3, { kind: 'synced', localCount: 10, remoteExtra: 0 }),
      row(4, { kind: 'invalid', reason: 'Folder không có file .txt' }),
      row(5, { kind: 'new', options: options(1), from: 11, to: 11 }),
    ];
  });

  const tab = (name: RegExp) => screen.getByRole('button', { name });

  it('counts each verdict in its tab and shows only that verdict', () => {
    render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
    expect(tab(/^Tất cả/).textContent).toBe('Tất cả5');
    expect(tab(/^Chương mới/).textContent).toBe('Chương mới2');
    expect(tab(/^Chưa đồng bộ/).textContent).toBe('Chưa đồng bộ1');
    expect(tab(/^Đã đồng bộ/).textContent).toBe('Đã đồng bộ1');
    expect(tab(/^Lỗi/).textContent).toBe('Lỗi1');

    fireEvent.click(tab(/^Lỗi/));
    expect(tab(/^Lỗi/).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Truyện 4')).toBeTruthy();
    expect(screen.queryByText('Truyện 1')).toBeNull();
    // Nothing to upload in this tab.
    expect(screen.queryByText(/Chọn tất cả/)).toBeNull();
  });

  it('selects all within the tab only, and uploads the picks of every tab', () => {
    render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
    // Stories with only new chapters are preselected.
    expect(tab(/^Upload/).textContent).toContain('Upload (2)');

    fireEvent.click(tab(/^Chưa đồng bộ/));
    fireEvent.click(screen.getByLabelText('Chọn tất cả truyện trong mục này'));
    expect(tab(/^Upload/).textContent).toContain('Upload (3)');

    fireEvent.click(tab(/^Chương mới/));
    fireEvent.click(screen.getByLabelText('Chọn tất cả truyện trong mục này'));
    expect(tab(/^Upload/).textContent).toContain('Upload (1)');

    fireEvent.click(tab(/^Upload/));
    expect(h.enqueue).toHaveBeenCalledWith([2]);
  });

  it('does not preselect a story that was dripping until its notice is dismissed: all the rest would go up at once', () => {
    localStorage.setItem('nk_ttc_drip', JSON.stringify({ plans: [{ bookId: 1, bookTitle: 'Truyện 1', account: 'me' }] }));
    render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
    const box = (title: string) => screen.getByLabelText<HTMLInputElement>(`Upload: ${title}`);
    expect([box('Truyện 1').checked, box('Truyện 5').checked]).toEqual([false, true]);
    expect(screen.getByText(/Trước đây đăng nhỏ giọt/).closest('li')!.textContent).toContain('Truyện 1');
    expect(screen.getAllByText(/Trước đây đăng nhỏ giọt/)).toHaveLength(1);
    // Still the user's choice.
    fireEvent.click(box('Truyện 1'));
    fireEvent.click(tab(/^Upload/));
    expect(h.enqueue).toHaveBeenCalledWith([1, 5]);
  });

  describe('stories on the server', () => {
    beforeEach(() => {
      h.rows = [
        row(1, { kind: 'new', options: options(2), from: 11, to: 12 }),
        row(6, { kind: 'server-new', digest: 'd6', newCount: 3 }),
        row(7, { kind: 'server-changed', digest: 'd7', overwrite: { from: 8, to: 10, local: 'Hai mới', remote: 'Hai' }, shrink: null }),
        row(8, { kind: 'server-changed', digest: 'd8', overwrite: null, shrink: { from: 120, to: 100 } }),
      ];
    });

    it('lists a push of new chapters under "Chương mới", preselected', () => {
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      expect(tab(/^Chương mới/).textContent).toBe('Chương mới2');
      expect(tab(/^Chưa đồng bộ/).textContent).toBe('Chưa đồng bộ2');
      expect(screen.getByText('Đẩy lên server: 3 chương TTC chưa có')).toBeTruthy();
      expect((screen.getByLabelText('Đẩy lên server: Truyện 6') as HTMLInputElement).checked).toBe(true);
      expect(tab(/^Upload/).textContent).toContain('Upload / đẩy (2)');
    });

    it('preselects the push of a story that was dripping: the server keeps its own pace', () => {
      localStorage.setItem('nk_ttc_drip', JSON.stringify({ plans: [{ bookId: 6, bookTitle: 'Truyện 6', account: 'me' }] }));
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      expect(screen.getByLabelText<HTMLInputElement>('Đẩy lên server: Truyện 6').checked).toBe(true);
      expect(screen.queryByText(/Trước đây đăng nhỏ giọt/)).toBeNull();
    });

    it('lists a push that overwrites or loses chapters under "Chưa đồng bộ", not preselected, and says what is lost', () => {
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      fireEvent.click(tab(/^Chưa đồng bộ/));
      expect((screen.getByLabelText('Đẩy lên server: Truyện 7') as HTMLInputElement).checked).toBe(false);
      expect((screen.getByLabelText('Đẩy lên server: Truyện 8') as HTMLInputElement).checked).toBe(false);
      expect(screen.getAllByText(/Đẩy lên server/)).toHaveLength(2);
      expect(screen.getByText(/ghi đè chương 8–10 trên TTC/)).toBeTruthy();
      expect(screen.getByText(/Folder: “Hai mới” · TTC: “Hai”/)).toBeTruthy();
      expect(screen.getByText(/server mất 20 chương/)).toBeTruthy();
      expect(screen.getByText(/folder 100, server 120/)).toBeTruthy();

      fireEvent.click(screen.getByLabelText('Đẩy lên server: Truyện 7'));
      fireEvent.click(tab(/^Upload/));
      expect(h.enqueue).toHaveBeenCalledWith([1, 6, 7]);
    });

    it('shows how each push went, and lets only a failed one be picked again', () => {
      h.serverJobs = { 6: { status: 'done' }, 7: { status: 'error', error: 'Server lỗi' } };
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      expect(screen.getByText('Đã đẩy')).toBeTruthy();
      expect(screen.getByText('Server lỗi')).toBeTruthy();
      expect((screen.getByLabelText('Đẩy lên server: Truyện 6') as HTMLInputElement).disabled).toBe(true);
      expect((screen.getByLabelText('Đẩy lên server: Truyện 7') as HTMLInputElement).disabled).toBe(false);
      expect(tab(/^Upload/).textContent).toContain('Upload (1)');
    });

    it('does not offer again a push that needs a new scan, and says how to get one', () => {
      h.serverJobs = { 6: { status: 'error', error: 'Hãy kiểm tra lại (bấm "Quét lại" rồi đẩy)', rescan: true }, 7: { status: 'error', error: 'Mất mạng' } };
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      expect((screen.getByLabelText('Đẩy lên server: Truyện 6') as HTMLInputElement).disabled).toBe(true);
      expect((screen.getByLabelText('Đẩy lên server: Truyện 7') as HTMLInputElement).disabled).toBe(false);
      expect(screen.getByText(/bấm "Quét lại" rồi đẩy/)).toBeTruthy();
    });

    it('shows a story with a command at work as waiting, with its badge, and does not let it be picked', () => {
      h.rows = [row(6, { kind: 'server-busy' })];
      h.serverJobs = { 6: { status: 'uploading' } };
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      expect(screen.getByText('Đang đẩy...')).toBeTruthy();
      expect(screen.getByText('Server đang xử lý truyện này, quét lại khi xong')).toBeTruthy();
      expect((screen.getByLabelText('Đẩy lên server: Truyện 6') as HTMLInputElement).disabled).toBe(true);
    });

    it('says to scan again once the command of a story has ended', () => {
      h.rows = [row(6, { kind: 'server-busy' })];
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      expect(screen.getByText('Đã xử lý xong, bấm “Quét lại” để kiểm tra')).toBeTruthy();
      expect(screen.queryByText(/Server đang xử lý/)).toBeNull();
    });

    it('does not say "0 chương" for a folder that only changed', () => {
      h.rows = [row(6, { kind: 'server-new', digest: 'd6', newCount: 0 })];
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      expect(screen.getByText('Đẩy lại folder lên server: folder có thay đổi, hoặc server đang báo lỗi truyện này')).toBeTruthy();
    });

    it.each([
      [{ uploads: 2, pushes: 0, locked: 0 }, 'Đã thêm 2 truyện vào hàng đợi upload.', 'status'],
      [{ uploads: 0, pushes: 3, locked: 0 }, 'Đang đẩy 3 truyện lên server, xem tiến độ ở từng truyện.', 'status'],
      [{ uploads: 1, pushes: 2, locked: 0 }, 'Đã thêm 1 truyện vào hàng đợi upload. Đang đẩy 2 truyện lên server, xem tiến độ ở từng truyện.', 'status'],
      [{ uploads: 1, pushes: 0, locked: 2 }, 'Đã thêm 1 truyện vào hàng đợi upload. 2 truyện bị bỏ qua vì đã nổi bảng qua server.', 'status'],
      [{ uploads: 0, pushes: 0, locked: 2 }, '2 truyện bị bỏ qua vì đã nổi bảng qua server: không có truyện nào được thêm.', 'alert'],
    ])('tells what pressing the button did: %j', (result, text, role) => {
      h.enqueue.mockReturnValue(result);
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      fireEvent.click(tab(/^(Upload|Đẩy)/));
      const notice = screen.getByRole(role);
      expect(notice.textContent).toBe(text);
    });

    it('tells in the introduction that a story on the server is pushed there', () => {
      render(<SyncScanModal onClose={vi.fn()} onOpenBook={vi.fn()} />);
      expect(screen.getByText(/Truyện nổi bảng qua server thì chương được đẩy lên server, không đăng thẳng lên TTC\./)).toBeTruthy();
    });
  });
});
