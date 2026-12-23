import { useEffect } from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { SettingsProvider, useSettingsContext } from '@/features/settings/context/SettingsContext';
import { storeSet } from '@/shared/utils/persistentStore';
import type { ChapterParser } from '../utils/chapterParser';
import { parseLocalChapters } from '../utils/localChapters';
import { readManifest } from '../utils/originals';
import { BoardProvider, useBoard } from './index';

const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>();
type Handler = (event: { payload: unknown }) => void;
const listen = vi.fn<(event: string, handler: Handler) => Promise<() => void>>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: (event: string, handler: Handler) => listen(event, handler) }));

/** The real parsing, without the worker (jsdom has none). */
const createParser = vi.fn<() => ChapterParser>();
const disposeParser = vi.fn();
vi.mock('../utils/chapterParser', () => ({ createChapterParser: () => createParser() }));

const STORY = {
  id: 1,
  title: 'Truyện 7',
  ttcBookId: 7,
  account: 'u',
  accountStatus: 'ok',
  status: 'running',
  lastError: null,
  crowded: false,
  partsSkipped: 0,
  settings: {
    enableSplit: false,
    maxWords: 2000,
    minWords: 900,
    roundUp: true,
    splitFromChapter: 3,
    skipChapters: 4,
    skipShortChapters: false,
    chapterPrice: 90,
    vipFromChapter: 60,
    vipMinWords: 1500,
    unlockTimer: '3d',
    initialBatch: 100,
    perTurn: 1,
    turnGapMinutes: 725,
    postWindows: '',
  },
};

let settings: ReturnType<typeof useSettingsContext>;
let board: ReturnType<typeof useBoard>;

/** A page of the app: it asks for the lists as soon as it opens. */
function Page() {
  const contexts = { settings: useSettingsContext(), board: useBoard() };
  useEffect(() => {
    ({ settings, board } = contexts);
  });
  const { engine } = contexts.board;
  useEffect(() => {
    void engine?.refresh();
  }, [engine]);
  return null;
}

const App = () => (
  <SettingsProvider>
    <BoardProvider>
      <Page />
    </BoardProvider>
  </SettingsProvider>
);

const realSetTimeout = setTimeout;
/** Let the promises settle; the clock of the app does not move. */
const settle = () => act(() => new Promise<void>((resolve) => realSetTimeout(resolve, 10)));
const pass = async (ms: number) => {
  act(() => void vi.advanceTimersByTime(ms));
  await settle();
};
const type = (apiKey: string) => act(() => settings.updateGlobalSettings('boardServer', { apiKey }));
const keysAsked = () => invoke.mock.calls.filter(([command]) => command === 'board_overview').map(([, args]) => args?.apiKey);
const commands = () => invoke.mock.calls.map(([command]) => command);
/** An event of the app, as Rust emits it. */
const emit = (name: string, payload: unknown = null) =>
  listen.mock.calls.filter(([event]) => event === name).forEach(([, handler]) => handler({ payload }));

describe('BoardProvider', () => {
  beforeAll(async () => {
    // Resolved here once, so the dynamic imports of the app are immediate.
    await import('@tauri-apps/api/core');
    await import('@tauri-apps/api/event');
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    localStorage.clear();
    storeSet('nk_global_settings', JSON.stringify({ boardServer: { apiKey: 'old:key' } }));
    listen.mockReset();
    listen.mockResolvedValue(() => {});
    createParser.mockReset();
    createParser.mockImplementation(() => ({
      firstChapter: async () => null,
      allChapters: async (files, opts) => parseLocalChapters(files, opts),
      manifest: async (files, opts) => readManifest(files, opts),
      manifestInfo: async (files, opts) => {
        const { digest, originals } = readManifest(files, opts);
        return { digest, count: originals.length };
      },
      dispose: disposeParser,
    }));
    disposeParser.mockReset();
    invoke.mockReset();
    invoke.mockImplementation(async (command) => {
      if (command === 'board_overview') {
        const accounts = [{ username: 'u', displayName: 'U', status: 'ok', loggedInAt: 1000, expiresAt: 0, storyGapMinutes: 5 }];
        return { stories: [STORY], accounts };
      }
      if (command === 'ttc_list_accounts') {
        return { active: 'u', accounts: [{ username: 'u', displayName: 'U', needsLogin: false, loggedInAt: 1000 }] };
      }
      throw new Error(`not expected: ${command}`);
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('asks once at the start, and writes each setting of a story to its own section', async () => {
    render(<App />);
    // The effect of a page runs before the engine starts: nothing is asked twice.
    await settle();
    expect(keysAsked()).toEqual([]);
    await pass(0);
    expect(keysAsked()).toEqual(['old:key']);
    expect(settings.bookSettings).toEqual({
      7: {
        splitter: { maxWords: 2000, minWords: 900, roundUp: true },
        ttcUploader: {
          enableSplit: false,
          splitFromChapter: 3,
          skipChapters: 4,
          skipShortChapters: false,
          chapterPrice: 90,
          vipFromChapter: 60,
          vipMinWords: 1500,
          unlockTimer: '3d',
        },
      },
    });
    expect(board.snapshot?.stories).toEqual([STORY]);
  });

  it('reads the settings of the books when it starts: it gives skipShortChapters only to one that has none', async () => {
    const on = { ...STORY.settings, skipShortChapters: true };
    storeSet('nk_ttc_board', JSON.stringify({ stories: [{ ...STORY, settings: on }, { ...STORY, id: 2, ttcBookId: 8, settings: on }] }));
    storeSet('nk_book_settings', JSON.stringify({ 7: { ttcUploader: { skipChapters: 4 } }, 8: { ttcUploader: { skipShortChapters: false } } }));
    render(<App />);
    await settle();
    // Nothing was asked of the server yet.
    expect(keysAsked()).toEqual([]);
    expect(settings.bookSettings).toEqual({
      7: { ttcUploader: { skipChapters: 4, skipShortChapters: true } },
      8: { ttcUploader: { skipShortChapters: false } },
    });
  });

  it('waits until a key is typed, and works with the old key meanwhile', async () => {
    render(<App />);
    await pass(0);
    for (const typed of ['n', 'ne', 'new:key']) {
      type(typed);
      await pass(700);
    }
    expect(keysAsked()).toEqual(['old:key']);
    await act(() => board.engine!.refresh());
    expect(keysAsked()).toEqual(['old:key', 'old:key']);

    await pass(100);
    expect(keysAsked()).toEqual(['old:key', 'old:key', 'new:key']);
    expect(board.snapshot).toMatchObject({ configured: true, error: null });
  });

  it('asks nothing when the key typed in the end is the one it had', async () => {
    render(<App />);
    await pass(0);
    type('old:ke');
    type('old:key');
    await pass(5000);
    expect(keysAsked()).toEqual(['old:key']);
  });

  it('stops at once when the key is cleared', async () => {
    render(<App />);
    await pass(0);
    type('new:key');
    type('');
    expect(board.snapshot?.configured).toBe(false);
    await act(() => board.engine!.refresh());
    await pass(3_600_000);
    expect(keysAsked()).toEqual(['old:key']);
    expect(board.engine?.lockReason(7)).not.toBeNull();
  });

  it('follows the TTC accounts until it is gone', async () => {
    const unlisten = vi.fn();
    listen.mockResolvedValue(unlisten);
    const { unmount } = render(<App />);
    await pass(0);
    expect(listen.mock.calls.map(([event]) => event)).toEqual(['ttc://accounts-changed', 'board://push-progress']);
    invoke.mockClear();
    emit('ttc://accounts-changed');
    await settle();
    expect(commands()).toEqual(['ttc_list_accounts']);

    unmount();
    expect(unlisten).toHaveBeenCalledTimes(2);
    invoke.mockClear();
    await pass(3_600_000);
    expect(commands()).toEqual([]);
  });

  it('stops listening also when it was gone before the listener was set', async () => {
    const unlisten = vi.fn();
    let ready: (stop: () => void) => void = () => {};
    listen.mockReturnValue(new Promise((resolve) => (ready = resolve)));
    const { unmount } = render(<App />);
    await settle();
    expect(listen).toHaveBeenCalledTimes(2);
    unmount();
    ready(unlisten);
    await settle();
    expect(unlisten).toHaveBeenCalledTimes(2);
  });

  it('pushes the folder picked for the story itself, and shows how far it is', async () => {
    const { unmount } = render(<App />);
    await pass(0);
    // A folder of the global settings belongs to no story.
    act(() => settings.updateGlobalSettings('ttcUploader', { folderPath: 'D:/khác' }));
    expect(await board.engine!.check(7, 'u')).toEqual({ kind: 'invalid', reason: 'Chưa chọn folder cho truyện này' });
    expect(createParser).not.toHaveBeenCalled();

    const answer = invoke.getMockImplementation()!;
    let finish: (result: unknown) => void = () => {};
    invoke.mockImplementation(async (command, args) => {
      if (command === 'ttc_read_folder_files') return [{ name: '1.txt', text: 'Chương 1: Một\n\nMột hai ba' }];
      if (command === 'ttc_fetch_chapters') return { success: true, chapters: [], totalPages: 1, totalChapters: 0, currentPage: 1 };
      if (command === 'board_push') return new Promise((resolve) => (finish = resolve));
      return answer(command, args);
    });
    act(() => settings.updateBookSettings(7, 'ttcUploader', { folderPath: 'D:/truyen/7' }));
    const check = await board.engine!.check(7, 'u');
    expect(check).toMatchObject({ kind: 'ready', originals: 1 });
    const argsOf = (command: string) => invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);
    expect(argsOf('ttc_read_folder_files')).toEqual([{ folderPath: 'D:/truyen/7' }]);
    expect(argsOf('ttc_fetch_chapters')).toMatchObject([{ bookId: 7, account: 'u' }]);

    let pushed: Promise<unknown> = Promise.resolve();
    act(() => {
      pushed = board.engine!.push(7, check.kind === 'ready' ? check.digest : '');
    });
    await settle();
    expect(argsOf('board_push')).toEqual([
      {
        apiKey: 'old:key',
        storyId: 1,
        sourceMode: 'headings',
        originals: [{ splitOrdinal: 1, title: 'Chương 1: Một', content: 'Một hai ba' }],
      },
    ]);
    act(() => emit('board://push-progress', { storyId: 1, sent: 200, total: 450 }));
    expect(board.snapshot?.activity).toEqual({ bookId: 7, text: 'Đang đẩy chương 200/450' });

    finish({ story: STORY, sent: 450, total: 1 });
    await act(() => pushed);
    expect(board.snapshot?.activity).toBeNull();
    // One parser for all, gone with the provider.
    expect(createParser).toHaveBeenCalledTimes(1);
    unmount();
    expect(disposeParser).toHaveBeenCalledTimes(1);
  });
});
