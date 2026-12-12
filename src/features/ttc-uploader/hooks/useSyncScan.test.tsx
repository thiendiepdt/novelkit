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
import { BoardApiError, type StoryView } from '../board/types';
import type { DripEngine, DripSnapshot } from '../drip/dripEngine';
import type { TtcChapter, TtcStory, UploadOptions } from '../types';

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

    let count = 0;
    act(() => { count = result.current.enqueue([1, 2, 3, 5]); });
    // The synced and the invalid story have nothing to upload.
    expect(count).toBe(2);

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
    const ready = (digest: string, newCount = 2): FolderCheck => ({
      kind: 'ready', digest, originals: 4, newCount, overwrite: null, shrink: null,
    });
    /** Stories on the server (they lock) and the answer of `check` for each. */
    let listed: Set<number>;
    let locks: Record<number, string>;
    let checks: Record<number, FolderCheck>;
    let gates: Record<number, { resolve: () => void; reject: (e: unknown) => void }>;
    const order: string[] = [];
    const board = {
      refresh: vi.fn(async () => { order.push('refresh'); }),
      storyOf: vi.fn((id: number) => (listed.has(id) ? ({ ttcBookId: id, status: 'running' } as StoryView) : undefined)),
      lockReason: vi.fn((id: number) => locks[id] ?? null),
      check: vi.fn<BoardEngine['check']>(async (id) => { order.push(`check ${id}`); return checks[id]; }),
      push: vi.fn<BoardEngine['push']>((id) => new Promise((resolve, reject) => {
        gates[id] = { resolve: () => resolve({ sent: 1, total: 4 }), reject };
      })),
    };
    const withBoard = ({ children }: { children: ReactNode }) =>
      wrapper({ children: <BoardContext.Provider value={{ engine: board as unknown as BoardEngine, snapshot: null }}>{children}</BoardContext.Provider> });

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
      order.length = 0;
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

    it('asks the server before the drip check, and scans an unlocked story as usual', async () => {
      listed = new Set();
      locks = {};
      const { result } = await scan();
      expect(board.check).not.toHaveBeenCalled();
      expect(stateOf(result.current.rows, 1)).toMatchObject({ kind: 'new', from: 3, to: 4 });
    });

    it('goes on with the scan when the refresh finds nothing new', async () => {
      board.refresh.mockImplementationOnce(async () => { order.push('refresh'); });
      const { result } = await scan();
      expect(result.current.error).toBeNull();
      expect(result.current.rows).toHaveLength(4);
    });

    it('pushes the selected stories one after another, and a failure does not stop the next', async () => {
      const { result } = await scan();
      let count = 0;
      act(() => { count = result.current.enqueue([1, 2, 3, 5]); });
      expect(count).toBe(2);
      expect(result.current.serverJobs).toEqual({ 1: { status: 'pending' }, 2: { status: 'pending' } });

      await waitFor(() => expect(board.push).toHaveBeenCalledTimes(1));
      expect(board.push).toHaveBeenLastCalledWith(1, 'd1');
      expect(result.current.serverJobs[1]).toEqual({ status: 'uploading' });
      expect(result.current.serverJobs[2]).toEqual({ status: 'pending' });

      await act(async () => gates[1].reject(new BoardApiError(500, 'server', 'Server lỗi')));
      await waitFor(() => expect(board.push).toHaveBeenCalledTimes(2));
      expect(board.push).toHaveBeenLastCalledWith(2, 'd2');
      expect(result.current.serverJobs[1]).toEqual({ status: 'error', error: 'Server lỗi' });
      expect(result.current.serverJobs[2]).toEqual({ status: 'uploading' });

      await act(async () => gates[2].resolve());
      await waitFor(() => expect(result.current.serverJobs[2]).toEqual({ status: 'done' }));
      expect(addJob).not.toHaveBeenCalled();
      expect(result.current.jobIds).toEqual({});
    });

    it('does not push again a story that waits, runs or is done; a failed one can be pushed again', async () => {
      const { result } = await scan();
      act(() => { result.current.enqueue([1, 2]); });
      let count = 0;
      act(() => { count = result.current.enqueue([1, 2]); });
      expect(count).toBe(0);

      await waitFor(() => expect(board.push).toHaveBeenCalledTimes(1));
      act(() => { count = result.current.enqueue([1]); });
      expect(count).toBe(0);

      await act(async () => gates[1].reject(new Error('Mất mạng')));
      await waitFor(() => expect(board.push).toHaveBeenCalledTimes(2));
      await act(async () => gates[2].resolve());
      await waitFor(() => expect(result.current.serverJobs[2]).toEqual({ status: 'done' }));

      act(() => { count = result.current.enqueue([2]); });
      expect(count).toBe(0);
      act(() => { count = result.current.enqueue([1]); });
      expect(count).toBe(1);
      expect(result.current.serverJobs[1]).toEqual({ status: 'pending' });
      await waitFor(() => expect(board.push).toHaveBeenCalledTimes(3));
    });

    it('tells the user to scan again when the digest is no longer good', async () => {
      const { result } = await scan();
      act(() => { result.current.enqueue([1]); });
      await waitFor(() => expect(board.push).toHaveBeenCalledTimes(1));
      await act(async () => gates[1].reject(
        new BoardApiError(0, 'check_again', 'Folder, cài đặt hay số chương trên server vừa thay đổi, hãy kiểm tra lại'),
      ));
      const job = result.current.serverJobs[1];
      expect(job.status).toBe('error');
      expect(job.error).toContain('hãy kiểm tra lại');
      expect(job.error).toContain('Quét lại');
    });

    it('skips a story that the server took since the scan, and shows it as invalid with the lock text', async () => {
      listed = new Set();
      locks = {};
      const { result } = await scan();
      expect(stateOf(result.current.rows, 1).kind).toBe('new');
      expect(stateOf(result.current.rows, 2).kind).toBe('changed');
      locks[1] = LOCK;
      let count = 0;
      act(() => { count = result.current.enqueue([1, 2]); });
      expect(count).toBe(1);
      expect(addJob).toHaveBeenCalledTimes(1);
      expect(addJob.mock.calls[0][0].book_id).toBe(2);
      expect(stateOf(result.current.rows, 1)).toEqual({ kind: 'invalid', reason: LOCK });
      expect(result.current.jobIds).toEqual({ 2: 'job-2' });
    });
  });
});

