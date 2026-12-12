import { useEffect } from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { SettingsProvider, useSettingsContext } from '@/features/settings/context/SettingsContext';
import { storeSet } from '@/shared/utils/persistentStore';
import { BoardProvider, useBoard } from './index';

const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>();
const listen = vi.fn<(event: string, handler: () => void) => Promise<() => void>>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: (event: string, handler: () => void) => listen(event, handler) }));

const STORY = {
  id: 1,
  title: 'Truyện 7',
  ttcBookId: 7,
  account: 'u',
  accountStatus: 'ok',
  status: 'running',
  lastError: null,
  settings: {
    enableSplit: false,
    maxWords: 2000,
    minWords: 900,
    roundUp: true,
    splitFromChapter: 3,
    skipChapters: 4,
    chapterPrice: 90,
    vipFromChapter: 60,
    vipMinWords: 1500,
    unlockTimer: '3d',
    initialBatch: 100,
    perTurn: 1,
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
    invoke.mockReset();
    invoke.mockImplementation(async (command) => {
      if (command === 'board_overview') {
        const accounts = [{ username: 'u', displayName: 'U', status: 'ok', loggedInAt: 1000, expiresAt: 0 }];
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
          chapterPrice: 90,
          vipFromChapter: 60,
          vipMinWords: 1500,
          unlockTimer: '3d',
        },
      },
    });
    expect(board.snapshot?.stories).toEqual([STORY]);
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
    expect(listen.mock.calls.map(([event]) => event)).toEqual(['ttc://accounts-changed']);
    invoke.mockClear();
    listen.mock.calls[0][1]();
    await settle();
    expect(commands()).toEqual(['ttc_list_accounts']);

    unmount();
    expect(unlisten).toHaveBeenCalledTimes(1);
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
    expect(listen).toHaveBeenCalledTimes(1);
    unmount();
    ready(unlisten);
    await settle();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
