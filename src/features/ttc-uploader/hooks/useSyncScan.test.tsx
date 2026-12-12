import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { SettingsProvider } from '@/features/settings/context/SettingsContext';
import { UploadQueueContext } from '@/shared/context/UploadQueueContext';
import { useSyncScan } from './useSyncScan';
import { DripContext } from '../drip/dripContextDefs';
import { BoardContext } from '../board/boardContextDefs';
import type { BoardEngine } from '../board/boardEngine';
import type { FolderCheck } from '../board/folderCheck';
import type { BoardSnapshot } from '../board/boardEngine';
import { BoardApiError, type StoryView } from '../board/types';
import type { DripEngine, DripSnapshot } from '../drip/dripEngine';
import type { TtcChapter, TtcStory, UploadOptions } from '../types';

const notifyUser = vi.fn<(title: string, body: string) => Promise<void>>(async () => {});
vi.mock('@/shared/utils/notify', () => ({ notifyUser: (title: string, body: string) => notifyUser(title, body) }));

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
// jsdom has no Web Worker: parse on the test thread instead.
vi.mock('../utils/chapterParser', async () => {
  const { parseLocalChapters } = await import('../utils/localChapters');
  return {
    createChapterParser: () => ({
      firstChapter: async (...args: Parameters<typeof parseLocalChapters>) =>
        parseLocalChapters(...args).find(c => c.index === 1) ?? null,
      allChapters: async (...args: Parameters<typeof parseLocalChapters>) => parseLocalChapters(...args),
      dispose: () => {},
    }),
  };
});

const story = (id: number, extra: Partial<TtcStory> = {}): TtcStory => ({
  id,
  title: `Truyện ${id}`,
  author: '',
  poster: '',
  category: '',
  status: 'ongoing',
  total_chapters: 2,
  latest_chapter_title: null,
  last_chap_updated: null,
  views: 0,
  follows: 0,
  ...extra,
});

/** A chapter file: "Chương n: title" plus `words` words of body. */
const file = (n: number, title: string, words = 50) => ({
  name: `${n}.txt`,
  text: `Chương ${n}: ${title}\n\n${Array.from({ length: words }, () => 'chữ').join(' ')}`,
});
const remote = (n: number, title: string, wordCount: number): TtcChapter => ({
  chapterNumber: n,
  title: `Chương ${n}: ${title}`,
  wordCount,
  views: 0,
  status: null,
  chapter_price: 0,
  last_chap_updated: null,
});

const BOOKS = [
  story(1),                       // folder has 2 new chapters
  story(2),                       // chapter 2 renamed in the folder
  story(3),                       // in sync
  story(4, { status: 'full' }),   // no folder
  story(5),                       // empty folder
];

const FOLDERS: Record<string, ReturnType<typeof file>[]> = {
  '/books/1': [file(1, 'Một'), file(2, 'Hai'), file(3, 'Ba'), file(4, 'Bốn')],
  '/books/2': [file(1, 'Một'), file(2, 'Hai mới'), file(3, 'Ba')],
  '/books/3': [file(1, 'Một'), file(2, 'Hai')],
  '/books/5': [],
};

const addJob = vi.fn<(options: UploadOptions, title: string) => string>(options => `job-${options.book_id}`);

const wrapper = ({ children }: { children: ReactNode }) => (
  <SettingsProvider>
    <UploadQueueContext.Provider
      value={{ jobs: [], addJob, waitForJob: vi.fn(), removeJob: vi.fn(), cancelJob: vi.fn(), clearDone: vi.fn(), getJobForBook: () => undefined }}
    >
      {children}
    </UploadQueueContext.Provider>
  </SettingsProvider>
);

describe('useSyncScan', () => {
  beforeEach(() => {
    localStorage.clear();
    const folder = (path: string) => ({ ttcUploader: { folderPath: path, enableSplit: false, chapterPrice: 0 } });
    localStorage.setItem('nk_book_settings', JSON.stringify({
      1: folder('/books/1'),
      2: folder('/books/2'),
      3: folder('/books/3'),
      5: folder('/books/5'),
    }));
    addJob.mockClear();
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'ttc_fetch_books') return { success: true, stories: BOOKS, totalPages: 1, totalStories: BOOKS.length, currentPage: 1 };
      if (cmd === 'ttc_read_folder_files') return FOLDERS[args.folderPath as string] ?? [];
      if (cmd === 'ttc_fetch_chapters') {
        // Every story has "Một" and "Hai" on TTC; the parser counts the heading line too.
        const chapters = [remote(1, 'Một', 53), remote(2, 'Hai', 53)];
        return { success: true, chapters, totalPages: 1, totalChapters: 2, currentPage: 1 };
      }
      throw new Error(`unexpected invoke ${cmd}`);
    });
  });

  it('scans every story with a folder and decides what to upload', async () => {
    const { result } = renderHook(() => useSyncScan('thiendiepdt'), { wrapper });
    await act(() => result.current.runScan());
    await waitFor(() => expect(result.current.checking).toBe(false));

    expect(invokeMock).toHaveBeenCalledWith('ttc_fetch_books', expect.objectContaining({ status: 'ongoing,full,paused' }));
    expect(result.current.rows.map(r => r.book.id)).toEqual([1, 2, 3, 5]);
    expect(result.current.noFolderCount).toBe(1);

    const byId = Object.fromEntries(result.current.rows.map(r => [r.book.id, r.state]));
    expect(byId[1]).toMatchObject({ kind: 'new', from: 3, to: 4 });
    expect(byId[2]).toMatchObject({
      kind: 'changed',
      fromIndex: 2,
      toIndex: 3,
      newCount: 1,
      firstDiff: { local: 'Chương 2: Hai mới', remote: 'Chương 2: Hai' },
    });
    expect(byId[3]).toEqual({ kind: 'synced', localCount: 2, remoteExtra: 0 });
    expect(byId[5]).toMatchObject({ kind: 'invalid', reason: 'Folder không có file .txt' });
  });

  it('queues one job per story, pinned to the account, with the planned chapters', async () => {
    const { result } = renderHook(() => useSyncScan('thiendiepdt'), { wrapper });
    await act(() => result.current.runScan());
    await waitFor(() => expect(result.current.checking).toBe(false));

    let queued = { uploads: 0, pushes: 0, locked: 0 };
    act(() => { queued = result.current.enqueue([1, 2, 3, 5]); });
    // The synced and the invalid story have nothing to upload.
    expect(queued).toEqual({ uploads: 2, pushes: 0, locked: 0 });

    const [appendOptions, appendTitle] = addJob.mock.calls[0];
    expect(appendOptions).toMatchObject({ book_id: 1, account: 'thiendiepdt' });
    expect(appendOptions.chapters.map(c => c.index)).toEqual([3, 4]);
    expect(appendTitle).toBe('Truyện 1 · 2 chương mới');

    const [overwriteOptions, overwriteTitle] = addJob.mock.calls[1];
    expect(overwriteOptions.chapters.map(c => c.index)).toEqual([2, 3]);
    expect(overwriteTitle).toBe('Truyện 2 · ghi đè chương 2–3');
    expect(result.current.jobIds).toEqual({ 1: 'job-1', 2: 'job-2' });
  });

  it('reports a TTC failure on the story instead of stopping the scan', async () => {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'ttc_fetch_chapters' && args.bookId === 1) throw 'HTTP 502';
      return base(cmd, args);
    });
    const { result } = renderHook(() => useSyncScan(), { wrapper });
    await act(() => result.current.runScan());
    await waitFor(() => expect(result.current.checking).toBe(false));

    const byId = Object.fromEntries(result.current.rows.map(r => [r.book.id, r.state]));
    expect(byId[1]).toMatchObject({ kind: 'invalid', reason: expect.stringContaining('HTTP 502') });
    expect(byId[3]).toMatchObject({ kind: 'synced' });
  });
  it('leaves stories that drip to the update board alone', async () => {
    const snapshot = {
      intervalMinutes: 5,
      lastTurnAt: 0,
      nextPostAt: 0,
      activity: null,
      history: [],
      plans: [{ bookId: 1, bookTitle: 'Truyện 1', account: 'thiendiepdt', initialBatch: 100, status: 'paused', createdAt: 0 }],
    } satisfies DripSnapshot;
    const withDrip = ({ children }: { children: ReactNode }) =>
      wrapper({ children: <DripContext.Provider value={{ engine: {} as DripEngine, snapshot }}>{children}</DripContext.Provider> });

    const { result } = renderHook(() => useSyncScan('thiendiepdt'), { wrapper: withDrip });
    await act(() => result.current.runScan());
    await waitFor(() => expect(result.current.checking).toBe(false));

    const row = result.current.rows.find(r => r.book.id === 1)!;
    expect(row.state).toMatchObject({ kind: 'invalid', reason: expect.stringContaining('nổi trên bảng cập nhật') });
    expect(invokeMock).not.toHaveBeenCalledWith('ttc_read_folder_files', { folderPath: '/books/1' });
  });

  describe('with stories on the update-board server', () => {
    const LOCK = 'Truyện đang nổi bảng qua server: bấm "Gỡ khỏi server" để đăng cách khác';
    const NONE = { uploads: 0, pushes: 0, locked: 0 };
    const ready = (digest: string, newCount = 2): FolderCheck => ({
      kind: 'ready', digest, originals: 4, newCount, overwrite: null, shrink: null,
    });
    /** Stories on the server (they lock) and the answer of `check` for each. */
    let listed: Set<number>;
    let locks: Record<number, string>;
    let checks: Record<number, FolderCheck>;
    let gates: Record<number, { resolve: () => void; reject: (e: unknown) => void }>;
    let snap: Pick<BoardSnapshot, 'busyBooks' | 'activity' | 'error'>;
    const order: string[] = [];
    const board = {
      refresh: vi.fn(async () => { order.push('refresh'); }),
      getSnapshot: vi.fn(() => snap),
      storyOf: vi.fn((id: number) => (listed.has(id) ? ({ ttcBookId: id, status: 'running' } as StoryView) : undefined)),
      lockReason: vi.fn((id: number) => locks[id] ?? null),
      check: vi.fn<BoardEngine['check']>(async (id) => { order.push(`check ${id}`); return checks[id]; }),
      push: vi.fn<BoardEngine['push']>((id) => new Promise((resolve, reject) => {
        gates[id] = { resolve: () => resolve({ sent: 1, total: 4 }), reject };
      })),
    };
    const withBoard = ({ children }: { children: ReactNode }) =>
      wrapper({
        children: (
          <BoardContext.Provider value={{ engine: board as unknown as BoardEngine, snapshot: snap as BoardSnapshot }}>
            {children}
          </BoardContext.Provider>
        ),
      });

    beforeEach(() => {
      listed = new Set([1, 2, 3, 5]);
      locks = { 1: LOCK, 2: LOCK, 3: LOCK, 5: LOCK };
      checks = {
        1: ready('d1'),
        2: { kind: 'ready', digest: 'd2', originals: 4, newCount: 1, overwrite: { from: 2, to: 4, local: 'Hai mới', remote: 'Hai' }, shrink: null },
        3: { kind: 'same', originals: 7 },
        5: { kind: 'invalid', reason: 'Folder không có file .txt' },
      };
      gates = {};
      snap = { busyBooks: [], activity: null, error: null };
      order.length = 0;
      notifyUser.mockClear();
      Object.values(board).forEach(fn => fn.mockClear());
    });

    const scan = async () => {
      const hook = renderHook(() => useSyncScan('thiendiepdt'), { wrapper: withBoard });
      await act(() => hook.result.current.runScan());
      await waitFor(() => expect(hook.result.current.checking).toBe(false));
      return hook;
    };
    const stateOf = (rows: ReturnType<typeof useSyncScan>['rows'], id: number) => rows.find(r => r.book.id === id)!.state;

    it('asks the server once before the first story, then checks each story with the account', async () => {
      const { result } = await scan();
      expect(board.refresh).toHaveBeenCalledTimes(1);
      expect(order).toEqual(['refresh', 'check 1', 'check 2', 'check 3', 'check 5']);
      expect(board.check).toHaveBeenCalledWith(1, 'thiendiepdt');
      expect(stateOf(result.current.rows, 1)).toEqual({ kind: 'server-new', digest: 'd1', newCount: 2 });
      expect(stateOf(result.current.rows, 2)).toEqual({
        kind: 'server-changed',
        digest: 'd2',
        overwrite: { from: 2, to: 4, local: 'Hai mới', remote: 'Hai' },
        shrink: null,
      });
      expect(stateOf(result.current.rows, 3)).toEqual({ kind: 'synced', localCount: 7, remoteExtra: 0 });
      expect(stateOf(result.current.rows, 5)).toEqual({ kind: 'invalid', reason: 'Folder không có file .txt' });
      // The server's folder check reads TTC itself; the scan never does for these stories.
      expect(invokeMock).not.toHaveBeenCalledWith('ttc_fetch_chapters', expect.anything());
      expect(invokeMock).not.toHaveBeenCalledWith('ttc_read_folder_files', expect.anything());
    });

    it('treats a shrinking folder as a risk too', async () => {
      checks[1] = { kind: 'ready', digest: 'd1', originals: 3, newCount: 0, overwrite: null, shrink: { from: 5, to: 3 } };
      const { result } = await scan();
      expect(stateOf(result.current.rows, 1)).toMatchObject({ kind: 'server-changed', shrink: { from: 5, to: 3 } });
    });

    it('shows a story that is locked but not in the list as invalid with the lock text, and never gives it to TTC', async () => {
      listed = new Set([2, 3, 5]);
      locks[1] = 'Đang đưa truyện lên server nổi bảng: đợi xong rồi mới đăng cách khác được';
      const { result } = await scan();
      expect(stateOf(result.current.rows, 1)).toEqual({ kind: 'invalid', reason: locks[1] });
      expect(board.check).not.toHaveBeenCalledWith(1, expect.anything());
      expect(invokeMock).not.toHaveBeenCalledWith('ttc_read_folder_files', { folderPath: '/books/1' });
      act(() => { result.current.enqueue([1]); });
      expect(addJob).not.toHaveBeenCalled();
    });

    it('scans an unlocked story as usual', async () => {
      listed = new Set();
      locks = {};
      const { result } = await scan();
      expect(board.check).not.toHaveBeenCalled();
      expect(stateOf(result.current.rows, 1)).toMatchObject({ kind: 'new', from: 3, to: 4 });
    });

    it('checks a story that has a drip plan and is on the server as a server story first', async () => {
      const dripSnapshot = {
        intervalMinutes: 5, lastTurnAt: 0, nextPostAt: 0, activity: null, history: [],
        plans: [{ bookId: 1, bookTitle: 'Truyện 1', account: 'thiendiepdt', initialBatch: 100, status: 'paused', createdAt: 0 }],
      } satisfies DripSnapshot;
      const both = ({ children }: { children: ReactNode }) =>
        withBoard({ children: <DripContext.Provider value={{ engine: {} as DripEngine, snapshot: dripSnapshot }}>{children}</DripContext.Provider> });
      const { result } = renderHook(() => useSyncScan('thiendiepdt'), { wrapper: both });
      await act(() => result.current.runScan());
      await waitFor(() => expect(result.current.checking).toBe(false));
      expect(stateOf(result.current.rows, 1)).toEqual({ kind: 'server-new', digest: 'd1', newCount: 2 });
    });

    it('shows the reason when the check of a story rejects, and goes on', async () => {
      board.check.mockRejectedValueOnce(new Error('Không đọc được'));
      const { result } = await scan();
      expect(stateOf(result.current.rows, 1)).toEqual({ kind: 'invalid', reason: 'Không đọc được' });
      expect(stateOf(result.current.rows, 2).kind).toBe('server-changed');
    });

    it('marks the listed stories invalid with the error of a failed refresh, and scans the others as usual', async () => {
      listed = new Set([2, 3]);
      locks = { 2: LOCK, 3: LOCK };
      snap = { busyBooks: [], activity: null, error: 'Không hỏi được server: hết thời gian' };
      const { result } = await scan();
      expect(board.refresh).toHaveBeenCalledTimes(1);
      expect(board.check).not.toHaveBeenCalled();
      expect(stateOf(result.current.rows, 2)).toEqual({ kind: 'invalid', reason: 'Không hỏi được server: hết thời gian' });
      expect(stateOf(result.current.rows, 3)).toEqual({ kind: 'invalid', reason: 'Không hỏi được server: hết thời gian' });
      expect(stateOf(result.current.rows, 1)).toMatchObject({ kind: 'new' });
    });

    it('shows a story that is still being pushed as busy, not with the error of a failed refresh', async () => {
      listed = new Set([2, 3]);
      locks = { 2: LOCK, 3: LOCK };
      snap = { busyBooks: [2], activity: null, error: 'Không hỏi được server: hết thời gian' };
      const { result } = await scan();
      expect(stateOf(result.current.rows, 2)).toEqual({ kind: 'server-busy' });
      expect(stateOf(result.current.rows, 3)).toEqual({ kind: 'invalid', reason: 'Không hỏi được server: hết thời gian' });
    });

    it('hands all selected stories to the engine at once, and a failure does not touch the others', async () => {
      const { result } = await scan();
      let queued = NONE;
      act(() => { queued = result.current.enqueue([1, 2, 3, 5]); });
      expect(queued).toEqual({ uploads: 0, pushes: 2, locked: 0 });
      expect(board.push.mock.calls).toEqual([[1, 'd1'], [2, 'd2']]);
      expect(result.current.serverJobs).toEqual({ 1: { status: 'pending' }, 2: { status: 'pending' } });

      await act(async () => gates[1].reject(new BoardApiError(500, 'server', 'Server lỗi')));
      expect(result.current.serverJobs[1]).toEqual({ status: 'error', error: 'Server lỗi' });
      expect(result.current.serverJobs[2]).toEqual({ status: 'pending' });

      await act(async () => gates[2].resolve());
      expect(result.current.serverJobs[2]).toEqual({ status: 'done' });
      expect(addJob).not.toHaveBeenCalled();
      expect(result.current.jobIds).toEqual({});
    });

    it('does not push again a story that waits, runs or is done; a failed one can be pushed again', async () => {
      const { result } = await scan();
      act(() => { result.current.enqueue([1, 2]); });
      let queued = NONE;
      act(() => { queued = result.current.enqueue([1, 2]); });
      expect(queued.pushes).toBe(0);
      expect(board.push).toHaveBeenCalledTimes(2);

      await act(async () => gates[1].reject(new Error('Mất mạng')));
      await act(async () => gates[2].resolve());
      act(() => { queued = result.current.enqueue([2]); });
      expect(queued.pushes).toBe(0);
      act(() => { queued = result.current.enqueue([1]); });
      expect(queued.pushes).toBe(1);
      expect(result.current.serverJobs[1]).toEqual({ status: 'pending' });
      expect(board.push).toHaveBeenCalledTimes(3);
    });

    it.each([
      ['check_again', 'Folder, cài đặt hay số chương trên server vừa thay đổi, hãy kiểm tra lại'],
      ['not_on_server', 'Truyện này không có trên server nổi bảng.'],
    ])('tells the user to scan again after %s, and does not offer it again before a rescan', async (code, message) => {
      const { result } = await scan();
      act(() => { result.current.enqueue([1]); });
      await act(async () => gates[1].reject(new BoardApiError(0, code, message)));
      const job = result.current.serverJobs[1];
      expect(job).toMatchObject({ status: 'error', rescan: true });
      expect(job.error).toContain(message);
      expect(job.error).toContain('Quét lại');
      let queued = NONE;
      act(() => { queued = result.current.enqueue([1]); });
      expect(queued.pushes).toBe(0);
    });

    it('does not check a story that has a command at work, and shows it as busy with its progress', async () => {
      const { result, rerender } = await scan();
      act(() => { result.current.enqueue([1, 2]); });
      snap = { busyBooks: [1, 2], activity: { bookId: 1, text: 'Đang đẩy chương 1/4' }, error: null };
      act(() => rerender());
      board.check.mockClear();
      await act(() => result.current.runScan());
      await waitFor(() => expect(result.current.checking).toBe(false));

      expect(board.check.mock.calls.map(([id]) => id)).toEqual([3, 5]);
      expect(stateOf(result.current.rows, 1).kind).toBe('server-busy');
      expect(stateOf(result.current.rows, 2).kind).toBe('server-busy');
      // The rescan forgot what this instance did; the engine still knows.
      expect(result.current.serverJobs).toEqual({ 1: { status: 'uploading' }, 2: { status: 'pending' } });
    });

    it('shows a command of the engine as busy for a hook that never pushed', async () => {
      snap = { busyBooks: [5], activity: null, error: null };
      const { result } = await scan();
      expect(result.current.serverJobs).toEqual({ 5: { status: 'pending' } });
    });

    it('skips a story that the server took since the scan, and shows it as invalid with the lock text', async () => {
      listed = new Set();
      locks = {};
      const { result } = await scan();
      expect(stateOf(result.current.rows, 1).kind).toBe('new');
      expect(stateOf(result.current.rows, 2).kind).toBe('changed');
      act(() => { result.current.enqueue([1]); });
      expect(result.current.jobIds).toEqual({ 1: 'job-1' });
      locks[1] = LOCK;
      let queued = NONE;
      act(() => { queued = result.current.enqueue([1, 2]); });
      expect(queued).toEqual({ uploads: 1, pushes: 0, locked: 1 });
      expect(addJob.mock.calls.map(([o]) => o.book_id)).toEqual([1, 2]);
      expect(stateOf(result.current.rows, 1)).toEqual({ kind: 'invalid', reason: LOCK });
      // The old upload of that story no longer shows next to the lock.
      expect(result.current.jobIds).toEqual({ 2: 'job-2' });
    });

    it('tells the outcome of the pushes in one notification when the modal was closed meanwhile', async () => {
      const { result, unmount } = await scan();
      act(() => { result.current.enqueue([1, 2]); });
      unmount();
      await act(async () => gates[1].reject(new Error('Mất mạng')));
      expect(notifyUser).not.toHaveBeenCalled();
      await act(async () => gates[2].resolve());
      expect(notifyUser).toHaveBeenCalledTimes(1);
      const [, body] = notifyUser.mock.calls[0];
      expect(body).toContain('1 truyện');
      expect(body).toContain('1 lỗi');
      expect(body).toContain('Truyện 1');
      expect(body).toContain('Mất mạng');
    });

    it('tells the outcome in a notification when a rescan started meanwhile', async () => {
      const { result } = await scan();
      act(() => { result.current.enqueue([1]); });
      await act(() => result.current.runScan());
      await waitFor(() => expect(result.current.checking).toBe(false));
      await act(async () => gates[1].resolve());
      expect(notifyUser).toHaveBeenCalledTimes(1);
      expect(notifyUser.mock.calls[0][1]).toContain('Đã đẩy 1 truyện');
    });

    it('does not notify while the modal is still there', async () => {
      const { result } = await scan();
      act(() => { result.current.enqueue([1]); });
      await act(async () => gates[1].resolve());
      expect(notifyUser).not.toHaveBeenCalled();
    });
  });
});
