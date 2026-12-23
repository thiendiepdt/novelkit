import { useEffect, useSyncExternalStore } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SettingsProvider, useSettingsContext } from '@/features/settings/context/SettingsContext';
import { SettingsModalProvider, useSettingsModal } from '@/features/settings/context/SettingsModalContext';
import type { PerBookSettings } from '@/features/settings/types';
import { BoardContext } from '../board/boardContextDefs';
import type { BoardEngine, BoardSnapshot } from '../board/boardEngine';
import type { FolderCheck } from '../board/folderCheck';
import { BoardApiError, type StorySettings, type StoryView } from '../board/types';
import type { TtcStory } from '../types';
import { BoardBookControls } from './BoardBookControls';

const openExternal = vi.fn<(url: string) => Promise<void>>(async () => {});
vi.mock('@/shared/utils/openExternal', () => ({ openExternal: (url: string) => openExternal(url) }));

const notifyUser = vi.fn<(title: string, body: string) => Promise<void>>(async () => {});
vi.mock('@/shared/utils/notify', () => ({ notifyUser: (title: string, body: string) => notifyUser(title, body) }));

const BOOK = { id: 7, title: 'Truyện A' } as TtcStory;

/** The same as the default settings of the app: nothing is unsaved. */
const SERVER: StorySettings = {
  enableSplit: true,
  maxWords: 1700,
  minWords: 1000,
  roundUp: false,
  splitFromChapter: 1,
  skipChapters: 0,
  skipShortChapters: false,
  chapterPrice: 0,
  vipFromChapter: 51,
  vipMinWords: 1450,
  unlockTimer: '',
  initialBatch: 100,
  perTurn: 1,
  turnGapMinutes: 725,
  postWindows: '',
};

const story = (patch: Partial<StoryView> = {}, settings: Partial<StorySettings> = {}): StoryView => ({
  id: 12,
  title: 'Truyện A',
  ttcBookId: 7,
  account: 'me',
  accountStatus: 'ok',
  status: 'running',
  nextTurnAt: Date.UTC(2099, 11, 12, 13, 15),
  lastBoardPostAt: null,
  ttcLastChapter: 180,
  originalsOnTtc: 120,
  originalsTotal: 450,
  partsTotal: 700,
  partsStale: false,
  partsSkipped: 0,
  lastError: null,
  failCount: 0,
  crowded: false,
  ...patch,
  settings: { ...SERVER, ...settings },
});

type Ready = Extract<FolderCheck, { kind: 'ready' }>;
const ready = (patch: Partial<Ready> = {}): Ready => ({
  kind: 'ready',
  digest: 'đồng ý',
  originals: 6,
  newCount: 6,
  overwrite: null,
  shrink: null,
  ...patch,
});
const OVERWRITE = { from: 2, to: 5, local: 'Chương 2: Mới', remote: 'Chương 2: Cũ' };

const ON_SERVER = 'đang ở trên server';
const MAYBE = 'có thể đã ở trên server';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let settings: ReturnType<typeof useSettingsContext>;
let modal: ReturnType<typeof useSettingsModal>;

function Probe() {
  const contexts = { settings: useSettingsContext(), modal: useSettingsModal() };
  useEffect(() => {
    ({ settings, modal } = contexts);
  });
  return null;
}

interface World {
  /** The story of the book, when it is in the list of the server. */
  story?: StoryView;
  /** A lock without a story in the list. */
  lock?: string | null;
  snapshot?: Partial<BoardSnapshot>;
  account?: string;
  uploadBusy?: boolean;
}

function open({ story: listed, lock = null, snapshot: patch, account = 'me', uploadBusy = false }: World = {}) {
  const now = {
    lock,
    snapshot: {
      configured: true,
      stories: listed ? [listed] : [],
      accounts: [],
      error: null,
      keyRefused: false,
      refreshedAt: 1,
      activity: null,
      busyBooks: [],
      alerts: [],
      ...patch,
    } as BoardSnapshot,
  };
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  /** The engine has news: as it emits them, outside of React. */
  const emit = (next: Partial<BoardSnapshot>, nextLock: string | null = null) => {
    now.snapshot = { ...now.snapshot, ...next };
    now.lock = nextLock;
    listeners.forEach((l) => l());
  };
  const storyOf: BoardEngine['storyOf'] = (bookId) => now.snapshot.stories.find((s) => s.ttcBookId === bookId);
  const commands = {
    check: vi.fn<BoardEngine['check']>(async () => ready()),
    launch: vi.fn<BoardEngine['launch']>(async () => {}),
    push: vi.fn<BoardEngine['push']>(async () => ({ sent: 1, total: 6 })),
    saveSettings: vi.fn<BoardEngine['saveSettings']>(async () => {}),
    undoSettings: vi.fn<BoardEngine['undoSettings']>(),
    pause: vi.fn<BoardEngine['pause']>(async () => {}),
    resume: vi.fn<BoardEngine['resume']>(async () => {}),
    requestResync: vi.fn<BoardEngine['requestResync']>(async () => {}),
    cancelResync: vi.fn<BoardEngine['cancelResync']>(async () => {}),
    remove: vi.fn<BoardEngine['remove']>(async () => {}),
    forget: vi.fn<BoardEngine['forget']>(),
    refresh: vi.fn<BoardEngine['refresh']>(async () => {}),
  };
  const engine = {
    ...commands,
    storyOf,
    lockReason: (bookId: number) => now.lock ?? (storyOf(bookId) ? ON_SERVER : null),
  } as unknown as BoardEngine;

  function App() {
    const snapshot = useSyncExternalStore(subscribe, () => now.snapshot);
    return (
      <SettingsProvider>
        <SettingsModalProvider>
          <BoardContext.Provider value={{ engine, snapshot }}>
            <Probe />
            <BoardBookControls book={BOOK} account={account} uploadBusy={uploadBusy} />
          </BoardContext.Provider>
        </SettingsModalProvider>
      </SettingsProvider>
    );
  }
  const { unmount } = render(<App />);
  return {
    ...commands,
    emit,
    show: (next: Partial<BoardSnapshot>, nextLock?: string | null) => act(() => emit(next, nextLock)),
    unmount,
    /** Names of the calls made to the engine. */
    called: () => Object.entries(commands).filter(([, fn]) => fn.mock.calls.length > 0).map(([name]) => name),
  };
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
/** The commands: not the one that only adds hours to the form. */
const commands = () => screen.queryAllByRole<HTMLButtonElement>('button').filter((b) => b.textContent !== ' Thêm khung giờ');
const buttons = () => commands().map((b) => b.textContent!.trim());
const enabled = () => commands().filter((b) => !b.disabled).map((b) => b.textContent!.trim());
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const press = async (name: string) => {
  fireEvent.click(button(name));
  await settle();
};
const field = (name: 'Đợt đầu' | 'Mỗi lượt') => screen.getByLabelText<HTMLInputElement>(`${name} (chương gốc)`);
const type = (name: 'Đợt đầu' | 'Mỗi lượt', value: string) => fireEvent.change(field(name), { target: { value } });
/** What the user edits in the toolbar. */
const edit = (splitter: PerBookSettings['splitter'], ttcUploader: PerBookSettings['ttcUploader'] = {}) =>
  act(() => {
    settings.updateBookSettings(7, 'splitter', splitter ?? {});
    settings.updateBookSettings(7, 'ttcUploader', ttcUploader);
  });
const unsaved = () => screen.queryByText(/^Chưa lưu/)?.textContent ?? null;
const says = (text: string | RegExp) => screen.queryByText(text) !== null;
const tooltip = async (name: string) => {
  fireEvent.mouseEnter(button(name).parentElement!);
  return (await screen.findByRole('tooltip')).textContent;
};

/** Why a button cannot be pressed, as a screen reader finds it. */
const reason = (name: string) => document.getElementById(button(name).getAttribute('aria-describedby') ?? '')?.textContent?.trim();
const status = () => screen.queryByRole('status')?.textContent || null;
const alerts = () => screen.queryAllByRole('alert').map((a) => a.textContent);

const QUEUED = 'Thao tác trước đó đang đợi tới lượt';
const RESPLIT = 'Đổi cách chia sẽ chia lại toàn bộ và ghi đè trên TTC các chương đã đăng có thay đổi.';
const STALE = 'Không hỏi được server, đang hiện trạng thái lần trước';

beforeEach(() => {
  localStorage.clear();
  openExternal.mockClear();
  notifyUser.mockClear();
});

describe('BoardBookControls: a story that is not on the server', () => {
  it('shows nothing without an engine (web)', () => {
    const { container } = render(
      <SettingsProvider>
        <SettingsModalProvider>
          <BoardBookControls book={BOOK} account="me" uploadBusy={false} />
        </SettingsModalProvider>
      </SettingsProvider>,
    );
    expect(container.innerHTML).toBe('');
  });

  it('sends the user to the right settings when there is no key', async () => {
    const world = open({ snapshot: { configured: false } });
    expect(says('Chưa có API key của server')).toBe(true);
    expect(buttons()).toEqual(['Mở Cài đặt']);
    await press('Mở Cài đặt');
    expect(modal).toMatchObject({ isOpen: true, category: 'boardServer', bookId: undefined });
    expect(world.called()).toEqual([]);
  });

  it('says what is wrong with a refused key instead of offering what cannot work', async () => {
    open({ snapshot: { keyRefused: true, error: 'Server không nhận API key này' } });
    expect(says('Server không nhận API key này')).toBe(true);
    expect(buttons()).toEqual(['Mở Cài đặt']);
  });

  it('launches at once when the push puts nothing at risk', async () => {
    const world = open();
    expect([field('Đợt đầu').value, field('Mỗi lượt').value]).toEqual(['100', '1']);
    await press('Đưa lên server');
    expect(world.check.mock.calls).toEqual([[7, 'me']]);
    expect(world.launch.mock.calls).toEqual([
      [{ bookId: 7, title: 'Truyện A', account: 'me', initialBatch: 100, perTurn: 1, turnGapMinutes: 725, postWindows: '', digest: 'đồng ý' }],
    ]);
    expect(world.called()).toEqual(['check', 'launch']);
  });

  it('asks first when chapters would be overwritten or lost', async () => {
    const world = open();
    world.check.mockResolvedValue(ready({ overwrite: OVERWRITE, shrink: { from: 10, to: 6 } }));
    type('Đợt đầu', '50');
    type('Mỗi lượt', '2');
    await press('Đưa lên server');
    expect(says('Chương 2–5 trên TTC khác với folder và sẽ bị ghi đè')).toBe(true);
    expect(says('Folder chỉ có 6 chương, server đang giữ 10')).toBe(true);
    // The first chapter that differs: a wrong folder shows at once.
    expect(says('Folder: “Chương 2: Mới” · TTC: “Chương 2: Cũ”')).toBe(true);
    expect(world.launch).not.toHaveBeenCalled();

    await press('Thôi');
    expect(buttons()).toEqual(['Đưa lên server']);
    expect(world.launch).not.toHaveBeenCalled();

    await press('Đưa lên server');
    await press('Vẫn tiếp tục');
    expect(world.launch.mock.calls).toEqual([[expect.objectContaining({ initialBatch: 50, perTurn: 2, digest: 'đồng ý' })]]);
    expect(says(/sẽ bị ghi đè/)).toBe(false);
  });

  it('shows why the folder cannot be used', async () => {
    const world = open();
    world.check.mockResolvedValueOnce({ kind: 'invalid', reason: 'Chưa chọn folder cho truyện này' });
    await press('Đưa lên server');
    expect(says('Chưa chọn folder cho truyện này')).toBe(true);
    expect(world.launch).not.toHaveBeenCalled();
    // Until the next action.
    await press('Đưa lên server');
    expect(says('Chưa chọn folder cho truyện này')).toBe(false);
    expect(world.launch).toHaveBeenCalledTimes(1);
  });

  it.each<[string, World, RegExp]>([
    ['an upload waits or runs', { uploadBusy: true }, /đang có tiến trình upload/],
    ['the account has no username yet', { account: '' }, /đăng nhập lại TTC/],
  ])('cannot be launched while %s', async (_name, world, why) => {
    open(world);
    expect(button('Đưa lên server').disabled).toBe(true);
    expect(await tooltip('Đưa lên server')).toMatch(why);
    expect(reason('Đưa lên server')).toMatch(why);
  });

  it('cannot be pressed twice: neither while it checks nor while it launches', async () => {
    const world = open();
    const checking = deferred<FolderCheck>();
    const launching = deferred<void>();
    world.check.mockReturnValueOnce(checking.promise);
    world.launch.mockReturnValueOnce(launching.promise);
    await press('Đưa lên server');
    expect(says('Đang kiểm tra folder')).toBe(true);
    expect(reason('Đưa lên server')).toBe('Đang kiểm tra folder');
    expect(enabled()).toEqual([]);
    expect([field('Đợt đầu').disabled, field('Mỗi lượt').disabled]).toEqual([true, true]);
    checking.resolve(ready());
    await settle();
    expect(world.launch).toHaveBeenCalledTimes(1);
    expect(enabled()).toEqual([]);
    // Other commands of the engine go first: it says nothing by itself then.
    expect(says(QUEUED)).toBe(true);
    launching.resolve();
    await settle();
    expect(enabled()).toEqual(['Đưa lên server']);
    expect(status()).toBe('Đã đưa truyện lên server');
    expect(notifyUser).not.toHaveBeenCalled();
  });

  it('is not launched behind the back of a user who left during the check', async () => {
    const world = open();
    const checking = deferred<FolderCheck>();
    world.check.mockReturnValueOnce(checking.promise);
    await press('Đưa lên server');
    // Another way of publishing was picked, or the story was closed: an upload may be next.
    world.unmount();
    checking.resolve(ready());
    await settle();
    expect(world.launch).not.toHaveBeenCalled();
    expect(notifyUser.mock.calls).toEqual([
      ['Nổi bảng qua server: chưa xong', '“Truyện A”: Chưa đưa lên server vì bạn rời truyện lúc đang kiểm tra folder: mở truyện rồi bấm lại.'],
    ]);
  });

  it('pushes when the story turns out to be on the server', async () => {
    const world = open();
    world.check.mockImplementationOnce(async () => {
      world.emit({ stories: [story()] });
      return ready();
    });
    await press('Đưa lên server');
    expect(world.push.mock.calls).toEqual([[7, 'đồng ý']]);
    expect(world.launch).not.toHaveBeenCalled();
  });

  it('shows the lock and the step while it is launched, then the story', async () => {
    const world = open();
    const launching = deferred<void>();
    world.launch.mockReturnValueOnce(launching.promise);
    type('Đợt đầu', '50');
    await press('Đưa lên server');
    world.show({ activity: { bookId: 7, text: 'Đang gửi cookie TTC' }, busyBooks: [7] }, 'đang đưa lên');
    expect(says('đang đưa lên')).toBe(true);
    expect(says('Đang gửi cookie TTC')).toBe(true);
    expect(buttons()).toEqual([]);

    // It was there already, with its own pace, and the push fails.
    world.show({ stories: [story()], activity: { bookId: 7, text: 'Đang đẩy chương' } }, 'đang đưa lên');
    expect(enabled()).toEqual(['Mở trên web']);
    world.show({ activity: null, busyBooks: [] });
    launching.reject(new BoardApiError(0, 'network', 'Không kết nối được server nổi bảng'));
    await settle();
    expect(alerts()).toEqual(['Không kết nối được server nổi bảng']);
    expect(field('Đợt đầu').value).toBe('100');
    expect(unsaved()).toBeNull();
    expect(enabled()).toContain('Đẩy chương mới');
  });

  it('describes an error for the user, until the next action', async () => {
    const world = open();
    world.launch.mockRejectedValueOnce(
      new BoardApiError(400, 'invalid_settings', 'maxWords phải từ 1 đến 100000', { field: 'maxWords' }),
    );
    await press('Đưa lên server');
    expect(says('Max: phải từ 1 đến 100000')).toBe(true);
    expect(enabled()).toEqual(['Đưa lên server']);
    const checking = deferred<FolderCheck>();
    world.check.mockReturnValueOnce(checking.promise);
    await press('Đưa lên server');
    expect(says('Max: phải từ 1 đến 100000')).toBe(false);
  });
});

describe('BoardBookControls: first batch and pace', () => {
  it.each<['Đợt đầu' | 'Mỗi lượt', string, string]>([
    ['Đợt đầu', '0', '0'],
    ['Đợt đầu', '-3', '0'],
    ['Đợt đầu', '200000', '100000'],
    ['Đợt đầu', '', '100'],
    ['Mỗi lượt', '20', '20'],
    ['Mỗi lượt', '25', '20'],
    ['Mỗi lượt', '0', '1'],
    ['Mỗi lượt', '1.6', '2'],
    ['Mỗi lượt', '', '1'],
  ])('%s typed as "%s" ends as %s', async (name, typed, kept) => {
    const world = open();
    type(name, typed);
    fireEvent.blur(field(name));
    expect(field(name).value).toBe(kept);
    await press('Đưa lên server');
    expect(world.launch.mock.calls[0][0]).toMatchObject({ [name === 'Đợt đầu' ? 'initialBatch' : 'perTurn']: Number(kept) });
  });

  it('never uses a value that is out of range, also before the box is left', async () => {
    const world = open({ story: story() });
    type('Mỗi lượt', '2');
    type('Mỗi lượt', '25');
    expect(field('Mỗi lượt').value).toBe('25');
    expect(unsaved()).toBe('Chưa lưu: Mỗi lượt 1 → 2');
    expect(world.called()).toEqual([]);
  });

  it('follows the server until it is edited', () => {
    const world = open({ story: story() });
    world.show({ stories: [story({}, { perTurn: 3 })] });
    expect(field('Mỗi lượt').value).toBe('3');
    expect(unsaved()).toBeNull();
    type('Mỗi lượt', '4');
    world.show({ stories: [story({}, { perTurn: 5 })] });
    expect(field('Mỗi lượt').value).toBe('4');
    expect(unsaved()).toBe('Chưa lưu: Mỗi lượt 5 → 4');
  });
});

describe('BoardBookControls: a story on the server', () => {
  it('shows where it is, in Vietnam time, and opens its page', async () => {
    open({ story: story() });
    expect(says('Đang chạy')).toBe(true);
    expect(says('20:15 12/12')).toBe(true);
    expect(says('120/450 chương gốc đã lên TTC')).toBe(true);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('120');
    expect(says('Đổi "Sắp xếp" hay "Dòng đầu = tên chương" thì phải đẩy lại folder.')).toBe(true);
    expect(buttons()).toEqual(['Đẩy chương mới', 'Tạm dừng', 'Đăng lại từ chương…', 'Gỡ khỏi server', 'Mở trên web']);
    await press('Mở trên web');
    expect(openExternal.mock.calls).toEqual([['https://ttc.vn-converter.org/truyen/12']]);
  });

  it('says that the turn has come, without news from the server', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: Date.UTC(2026, 11, 12, 13, 14) });
    try {
      open({ story: story({ nextTurnAt: Date.UTC(2026, 11, 12, 13, 15) }) });
      expect(says('20:15 12/12')).toBe(true);
      act(() => void vi.advanceTimersByTime(60_000));
      expect(says('Sắp đăng')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows its last error', () => {
    open({ story: story({ status: 'error', lastError: 'TTC từ chối' }) });
    expect(says('Lỗi')).toBe(true);
    expect(says('TTC từ chối')).toBe(true);
  });

  it.each<[StoryView['status'], 'pause' | 'resume']>([
    ['running', 'pause'],
    ['caught_up', 'pause'],
    ['paused', 'resume'],
    ['error', 'resume'],
  ])('%s: can %s', async (status, action) => {
    const world = open({ story: story({ status }) });
    await press(action === 'pause' ? 'Tạm dừng' : 'Chạy lại');
    expect(world[action].mock.calls).toEqual([[7]]);
    expect(world.called()).toEqual([action]);
  });

  it('pushes new chapters, and asks first in the same way', async () => {
    const world = open({ story: story() });
    await press('Đẩy chương mới');
    expect(world.check.mock.calls).toEqual([[7, 'me']]);
    expect(world.push.mock.calls).toEqual([[7, 'đồng ý']]);
    expect(status()).toBe('Đã đẩy 1 chương có nội dung mới, server đang giữ 6 chương gốc');

    world.check.mockResolvedValueOnce(ready({ digest: 'khác', shrink: { from: 10, to: 6 } }));
    await press('Đẩy chương mới');
    expect(alerts()).toEqual(['Folder chỉ có 6 chương, server đang giữ 10']);
    expect(status()).toBeNull();
    expect(world.push).toHaveBeenCalledTimes(1);
    await press('Vẫn tiếp tục');
    expect(world.push.mock.calls[1]).toEqual([7, 'khác']);
    expect(world.launch).not.toHaveBeenCalled();
  });

  it('says so when the folder has nothing new', async () => {
    const world = open({ story: story() });
    world.check.mockResolvedValueOnce({ kind: 'same', originals: 6 });
    await press('Đẩy chương mới');
    expect(status()).toBe('Folder không có gì mới so với lần đẩy trước');
    expect(world.push).not.toHaveBeenCalled();
  });

  it('does not launch a story that went from the server during the check of a push', async () => {
    const world = open({ story: story() });
    world.check.mockImplementationOnce(async () => {
      world.emit({ stories: [] });
      return ready();
    });
    await press('Đẩy chương mới');
    expect(world.called()).toEqual(['check']);
    expect(alerts()).toEqual(['Truyện không còn trên server nên chưa đẩy gì. Muốn đăng tiếp thì đưa truyện lên server lại.']);
  });

  it('says the story is gone before it asks about the risks of a push', async () => {
    const world = open({ story: story() });
    world.check.mockImplementationOnce(async () => {
      world.emit({ stories: [] });
      return ready({ overwrite: OVERWRITE, shrink: { from: 10, to: 6 } });
    });
    await press('Đẩy chương mới');
    expect(alerts()).toEqual(['Truyện không còn trên server nên chưa đẩy gì. Muốn đăng tiếp thì đưa truyện lên server lại.']);
    expect(screen.queryByRole('button', { name: 'Vẫn tiếp tục' })).toBeNull();
    expect(world.called()).toEqual(['check']);
  });

  it('keeps the element that announces results in the page before any result comes', async () => {
    const world = open({ story: story() });
    const announcer = screen.getByRole('status');
    expect(announcer.textContent).toBe('');
    world.check.mockResolvedValueOnce({ kind: 'same', originals: 6 });
    await press('Đẩy chương mới');
    expect(screen.getByRole('status')).toBe(announcer);
    expect(announcer.textContent).toBe('Folder không có gì mới so với lần đẩy trước');
  });

  it('goes on with a push when the user leaves: nothing else can post this story', async () => {
    const world = open({ story: story() });
    const checking = deferred<FolderCheck>();
    world.check.mockReturnValueOnce(checking.promise);
    await press('Đẩy chương mới');
    world.unmount();
    checking.resolve(ready());
    await settle();
    expect(world.push.mock.calls).toEqual([[7, 'đồng ý']]);
    expect(notifyUser.mock.calls).toEqual([
      ['Nổi bảng qua server', '“Truyện A”: Đã đẩy 1 chương có nội dung mới, server đang giữ 6 chương gốc'],
    ]);
  });

  it('disables its buttons while a command for it runs, whoever gave it', () => {
    const world = open({ story: story() });
    type('Mỗi lượt', '2');
    world.show({ activity: { bookId: 8, text: 'Đang đẩy chương 1/9' } });
    expect(says('Đang đẩy chương 1/9')).toBe(false);
    expect(enabled()).toEqual(['Tạm dừng', 'Đăng lại từ chương…', 'Gỡ khỏi server', 'Mở trên web', 'Hoàn tác', 'Lưu lên server']);
    world.show({ activity: { bookId: 7, text: 'Đang đẩy chương 200/450' } });
    expect(says('Đang đẩy chương 200/450')).toBe(true);
    expect(enabled()).toEqual(['Mở trên web']);
    expect(reason('Tạm dừng')).toBe('Đang đẩy chương 200/450');
  });

  it('disables them also while a command given before the story was opened again waits', () => {
    const world = open({ story: story(), snapshot: { activity: { bookId: 8, text: 'Đang đẩy chương 1/9' }, busyBooks: [8, 7] } });
    expect(says(QUEUED)).toBe(true);
    expect(enabled()).toEqual(['Mở trên web']);
    expect([field('Đợt đầu').disabled, field('Mỗi lượt').disabled]).toEqual([true, true]);
    // The step takes the place of that line once it is at work.
    world.show({ activity: { bookId: 7, text: 'Đang đọc folder' }, busyBooks: [7] });
    expect([says(QUEUED), says('Đang đọc folder')]).toEqual([false, true]);
    world.show({ activity: null, busyBooks: [8] });
    expect(enabled()).toEqual(['Đẩy chương mới', 'Tạm dừng', 'Đăng lại từ chương…', 'Gỡ khỏi server', 'Mở trên web']);
  });

  it('is removed only after a second press, which says that TTC keeps its chapters', async () => {
    const world = open({ story: story() });
    await press('Gỡ khỏi server');
    expect(says(/Các chương đã đăng trên TTC không bị đụng tới/)).toBe(true);
    expect(world.remove).not.toHaveBeenCalled();
    await press('Thôi');
    expect(says(/không bị đụng tới/)).toBe(false);
    await press('Gỡ khỏi server');
    await press('Vẫn gỡ');
    expect(world.remove.mock.calls).toEqual([[7]]);
  });

  it('drops a question about a story that is gone meanwhile', async () => {
    const world = open({ story: story() });
    type('Mỗi lượt', '2');
    await press('Gỡ khỏi server');
    world.show({ stories: [] });
    expect(buttons()).toEqual(['Đưa lên server']);
    expect(field('Mỗi lượt').value).toBe('1');
  });
});

describe('BoardBookControls: repost from a chapter', () => {
  const input = () => screen.getByLabelText<HTMLInputElement>('Đăng lại từ chương');
  const SENTENCE = 'Server sẽ ghi đè chương 30 → 180 trên TTC bằng bản đang có trên server, ngay ở lượt kế, không chờ lịch.';

  it('asks for the chapter, says what will be overwritten, and sends it', async () => {
    const world = open({ story: story() });
    await press('Đăng lại từ chương…');
    expect(input().min).toBe('1');
    expect(input().max).toBe('180');
    expect(button('Đăng lại').disabled).toBe(true);
    fireEvent.change(input(), { target: { value: '30' } });
    expect(says(SENTENCE)).toBe(true);
    expect(button('Đăng lại').disabled).toBe(false);
    await press('Đăng lại');
    expect(world.requestResync.mock.calls).toEqual([[7, 30]]);
    expect(screen.queryByLabelText('Đăng lại từ chương')).toBeNull();
  });

  it.each(['0', '181', '2.5', ''])('does not send %j', async (value) => {
    const world = open({ story: story() });
    await press('Đăng lại từ chương…');
    fireEvent.change(input(), { target: { value } });
    expect(button('Đăng lại').disabled).toBe(true);
    expect(world.requestResync).not.toHaveBeenCalled();
  });

  it('can be dropped with "Thôi"', async () => {
    const world = open({ story: story() });
    await press('Đăng lại từ chương…');
    await press('Thôi');
    expect(screen.queryByLabelText('Đăng lại từ chương')).toBeNull();
    expect(world.requestResync).not.toHaveBeenCalled();
  });

  it('cannot be asked while nothing is on TTC', () => {
    open({ story: story({ ttcLastChapter: 0 }) });
    const b = button('Đăng lại từ chương…');
    expect(b.disabled).toBe(true);
    expect(b.getAttribute('aria-describedby')).toBe(screen.getByText('Truyện chưa có chương nào trên TTC').id);
  });

  it.each([[{ status: 'paused' as const }], [{ status: 'error' as const }], [{ accountStatus: 'needs_login' as const }]])(
    'says it waits until the story runs again for %j',
    async (patch) => {
      open({ story: story({ ...patch, resyncFrom: 30 }) });
      expect(says('Sẽ đăng lại chương 30 → 180 khi truyện chạy lại.')).toBe(true);
      await press('Đăng lại từ chương…');
      fireEvent.change(input(), { target: { value: '30' } });
      expect(says('Server sẽ ghi đè chương 30 → 180 trên TTC bằng bản đang có trên server khi truyện chạy lại.')).toBe(true);
    },
  );

  it('says why the server refused, without crashing, also an old server', async () => {
    const world = open({ story: story() });
    world.requestResync.mockRejectedValueOnce(new BoardApiError(404, 'resync_unsupported', 'Server chưa hỗ trợ đăng lại từ chương: nhờ người quản lý server cập nhật.'));
    await press('Đăng lại từ chương…');
    fireEvent.change(input(), { target: { value: '30' } });
    await press('Đăng lại');
    expect(alerts()).toEqual(['Server chưa hỗ trợ đăng lại từ chương: nhờ người quản lý server cập nhật.']);
    expect(buttons()).toContain('Đăng lại từ chương…');
  });

  it('keeps the form and the number typed when the server refuses, so it can be sent again', async () => {
    const world = open({ story: story() });
    world.requestResync.mockRejectedValueOnce(new BoardApiError(400, 'not_on_ttc', 'Chương 30 chưa lên TTC'));
    await press('Đăng lại từ chương…');
    fireEvent.change(input(), { target: { value: '30' } });
    await press('Đăng lại');
    expect(alerts()).toEqual(['Chương 30 chưa lên TTC']);
    expect(input().value).toBe('30');
    await press('Đăng lại');
    expect(world.requestResync.mock.calls).toEqual([[7, 30], [7, 30]]);
    expect(alerts()).toEqual([]);
    expect(screen.queryByLabelText('Đăng lại từ chương')).toBeNull();
  });

  it('offers no repost with a key the server refuses, and a form left open cannot send', async () => {
    const world = open({ story: story() });
    await press('Đăng lại từ chương…');
    fireEvent.change(input(), { target: { value: '30' } });
    world.show({ keyRefused: true, error: 'Server không nhận API key này' });
    expect(buttons()).not.toContain('Đăng lại từ chương…');
    expect(button('Đăng lại').disabled).toBe(true);
    expect(reason('Đăng lại')).toContain('Server không nhận API key này');
  });

  it('gives both reasons while a command runs and nothing is on TTC', () => {
    open({ story: story({ ttcLastChapter: 0 }), snapshot: { activity: { bookId: 7, text: 'Đang đẩy chương 1/9' }, busyBooks: [7] } });
    const ids = button('Đăng lại từ chương…').getAttribute('aria-describedby')!.split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent?.trim())).toEqual([
      'Đang đẩy chương 1/9',
      'Truyện chưa có chương nào trên TTC',
    ]);
  });

  it('shows a request that waits, and takes it back', async () => {
    const world = open({ story: story({ resyncFrom: 30 }) });
    expect(says('Sẽ đăng lại chương 30 → 180 ở lượt kế.')).toBe(true);
    await press('Huỷ');
    expect(world.cancelResync.mock.calls).toEqual([[7]]);
  });

  it('tells, in the form, that a smaller pending number is kept; the sentence is a polite live region', async () => {
    open({ story: story({ resyncFrom: 30 }) });
    await press('Đăng lại từ chương…');
    expect(says('Đang chờ đăng lại từ chương 30: số nhỏ hơn sẽ được giữ.')).toBe(true);
    fireEvent.change(input(), { target: { value: '40' } });
    expect(screen.getByText(/Server sẽ ghi đè chương 40/).closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('does not mention a kept number in the form when nothing waits', async () => {
    open({ story: story() });
    await press('Đăng lại từ chương…');
    expect(says(/số nhỏ hơn sẽ được giữ/)).toBe(false);
  });

  it.each([[{}], [{ resyncFrom: null }]])('shows no request for %j (also an older server)', (patch) => {
    open({ story: story(patch) });
    expect(says(/Sẽ đăng lại chương/)).toBe(false);
    expect(buttons()).not.toContain('Huỷ');
  });
});

describe('BoardBookControls: schedule', () => {
  const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
  const put = (label: string, value: string) => fireEvent.change(box(label), { target: { value } });
  const BAD = 'Khung giờ: mỗi khung phải dài ít nhất 30 phút';

  it('launches with the hours and the gap, in the order of the day', async () => {
    const world = open();
    expect(says('Cả ngày')).toBe(true);
    await press('Thêm khung giờ');
    await press('Thêm khung giờ');
    put('Cách nhau (giờ)', '24');
    put('Cách nhau (phút)', '0');
    await press('Đưa lên server');
    expect(world.launch.mock.calls[0][0]).toMatchObject({ turnGapMinutes: 1440, postWindows: '07:00-10:00,19:00-22:00' });
  });

  it('lists the edits and saves them', async () => {
    const world = open({ story: story() });
    expect([box('Cách nhau (giờ)').value, box('Cách nhau (phút)').value]).toEqual(['12', '5']);
    put('Cách nhau (giờ)', '3');
    await press('Thêm khung giờ');
    expect(unsaved()).toBe('Chưa lưu: Cách nhau 12 giờ 5 phút → 3 giờ 5 phút · Khung giờ cả ngày → 19:00–22:00');
    await press('Lưu lên server');
    expect(world.saveSettings.mock.calls).toEqual([[7, { initialBatch: 100, perTurn: 1, turnGapMinutes: 185, postWindows: '19:00-22:00' }]]);
  });

  it('is not changed by hours given in another order', async () => {
    open({ story: story({}, { postWindows: '07:00-10:00,19:00-22:00' }) });
    put('Khung 1, từ', '19:00');
    put('Khung 1, đến', '22:00');
    put('Khung 2, từ', '07:00');
    put('Khung 2, đến', '10:00');
    expect(unsaved()).toBeNull();
  });

  it('says what is wrong with the hours, and sends nothing meanwhile', async () => {
    const world = open({ story: story({}, { postWindows: '19:00-22:00' }) });
    put('Khung 1, đến', '19:00');
    expect(button('Lưu lên server').disabled).toBe(true);
    expect(reason('Lưu lên server')).toBe(BAD);
    expect(button('Đẩy chương mới').disabled).toBe(true);
    await press('Bỏ khung 1');
    expect(says('Cả ngày')).toBe(true);
    expect(button('Lưu lên server').disabled).toBe(false);
    expect(world.called()).toEqual([]);
  });

  it('cannot launch with such hours either', async () => {
    open();
    await press('Thêm khung giờ');
    put('Khung 1, từ', '22:00');
    expect(button('Đưa lên server').disabled).toBe(true);
    expect(reason('Đưa lên server')).toBe(BAD);
  });

  it('offers the hours of the day as the app writes them, and keeps one set on the web', () => {
    open({ story: story({}, { postWindows: '19:15-22:00' }) });
    expect(box('Khung 1, từ').value).toBe('19:15');
    const offered = [...(box('Khung 1, đến') as unknown as HTMLSelectElement).options].map((o) => o.value);
    expect([offered.length, offered[0], offered.at(-1)]).toEqual([48, '00:00', '23:30']);
  });

  it('counts the first batch of a new story as its first post', () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2099, 0, 1, 0, 0));
    try {
      open();
      expect(says('19:05 01/01 · 07:10 02/01 · 19:15 02/01')).toBe(true);
      type('Đợt đầu', '0');
      expect(says('07:00 01/01 · 19:05 01/01 · 07:10 02/01')).toBe(true);
    } finally {
      vi.mocked(Date.now).mockRestore();
    }
  });

  it('starts from the turn the server tells, as long as its schedule is not edited', () => {
    // 10 minutes after its own time: another story goes first.
    open({ story: story({ lastBoardPostAt: Date.UTC(2099, 0, 1, 0, 0), nextTurnAt: Date.UTC(2099, 0, 1, 12, 15) }) });
    expect(says('19:15 01/01 · 07:20 02/01 · 19:25 02/01')).toBe(true);
    type('Mỗi lượt', '2');
    expect(says('19:15 01/01 · 07:20 02/01 · 19:25 02/01')).toBe(true);
  });

  it('shows the next turns as they are edited, from the last post on', () => {
    open({ story: story({ lastBoardPostAt: Date.UTC(2099, 0, 1, 0, 0), nextTurnAt: null }) });
    expect(says('19:05 01/01 · 07:10 02/01 · 19:15 02/01')).toBe(true);
    put('Cách nhau (giờ)', '24');
    put('Cách nhau (phút)', '0');
    expect(says('07:00 02/01 · 07:00 03/01 · 07:00 04/01')).toBe(true);
  });

  it('says that a shorter gap does not mean more time on the board', () => {
    open({ story: story() });
    expect(says(/không nổi bảng nhiều hơn/)).toBe(false);
    put('Cách nhau (phút)', '4');
    expect(says(/không nổi bảng nhiều hơn/)).toBe(true);
  });

  it.each([
    ['30', 30],
    ['15', 15],
    ['5', 5],
  ])('takes "%s" minutes as they are typed, key by key, without hours', (text, minutes) => {
    open({ story: story({}, { turnGapMinutes: 725 }) });
    put('Cách nhau (giờ)', '0');
    const before = box('Cách nhau (phút)');
    for (let i = 1; i <= text.length; i++) {
      put('Cách nhau (phút)', text.slice(0, i));
      // What is typed so far stays as it is.
      expect(before.value).toBe(text.slice(0, i));
    }
    fireEvent.blur(before);
    expect(unsaved()).toBe(`Chưa lưu: Cách nhau 12 giờ 5 phút → ${minutes} phút`);
  });

  it('takes too few minutes as the fewest, once the box is left', () => {
    open({ story: story({}, { turnGapMinutes: 60 }) });
    put('Cách nhau (giờ)', '0');
    put('Cách nhau (phút)', '3');
    fireEvent.blur(box('Cách nhau (phút)'));
    expect(box('Cách nhau (phút)').value).toBe('5');
  });

  it('says that new chapters go up at once while the first batch is not complete', () => {
    open({ story: story({ originalsOnTtc: 58, originalsTotal: 58 }) });
    expect(says(/^TTC mới có 58\/100 chương của Đợt đầu: chương mới đẩy lên sẽ đăng ngay/)).toBe(true);
    expect(says(/^Các lượt tới/)).toBe(false);
    type('Đợt đầu', '58');
    expect(says(/chương mới đẩy lên sẽ đăng ngay/)).toBe(false);
    expect(says(/^Các lượt tới/)).toBe(true);
  });

  it('never goes under 5 minutes', () => {
    open({ story: story({}, { turnGapMinutes: 60 }) });
    put('Cách nhau (giờ)', '0');
    expect([box('Cách nhau (giờ)').value, box('Cách nhau (phút)').value]).toEqual(['0', '5']);
  });

  it('tells when its hours have no room for it', () => {
    open({ story: story({ crowded: true }) });
    expect(says(/khung giờ này không đủ chỗ, chờ khung sau/)).toBe(true);
  });
});

describe('BoardBookControls: settings that are not saved', () => {
  it('lists what differs and sends nothing by itself', () => {
    const world = open({ story: story() });
    expect(unsaved()).toBeNull();
    edit({ maxWords: 1500 });
    type('Mỗi lượt', '2');
    expect(unsaved()).toBe('Chưa lưu: Max 1700 → 1500 · Mỗi lượt 1 → 2');
    edit({ maxWords: 1700 });
    expect(unsaved()).toBe('Chưa lưu: Mỗi lượt 1 → 2');
    type('Mỗi lượt', '1');
    expect(unsaved()).toBeNull();
    // Settings that only this machine has are not the server's business.
    edit({}, { uploadDelayMs: 900, localSortMode: 'file' });
    expect(unsaved()).toBeNull();
    expect(world.called()).toEqual([]);
  });

  it('holds back a push until they are saved or undone', async () => {
    const world = open({ story: story() });
    edit({}, { chapterPrice: 90 });
    expect(button('Đẩy chương mới').disabled).toBe(true);
    expect(await tooltip('Đẩy chương mới')).toBe('Lưu hoặc hoàn tác cài đặt trước rồi mới đẩy chương mới được');
    expect(reason('Đẩy chương mới')).toBe('Lưu hoặc hoàn tác cài đặt trước rồi mới đẩy chương mới được');
    expect(world.called()).toEqual([]);
  });

  it('holds back a push that was about to be confirmed as well', async () => {
    const world = open({ story: story() });
    world.check.mockResolvedValueOnce(ready({ overwrite: OVERWRITE }));
    await press('Đẩy chương mới');
    edit({ maxWords: 1500 });
    expect(button('Vẫn tiếp tục').disabled).toBe(true);
    expect(reason('Vẫn tiếp tục')).toBe('Lưu hoặc hoàn tác cài đặt trước rồi mới đẩy chương mới được');
  });

  it('saves a price at once, with the pace', async () => {
    const world = open({ story: story() });
    world.saveSettings.mockImplementationOnce(async () => {
      world.emit({ stories: [story({}, { chapterPrice: 90, perTurn: 2 })] });
    });
    edit({}, { chapterPrice: 90 });
    type('Mỗi lượt', '2');
    await press('Lưu lên server');
    expect(world.saveSettings.mock.calls).toEqual([[7, { initialBatch: 100, perTurn: 2, turnGapMinutes: 725, postWindows: '' }]]);
    expect(unsaved()).toBeNull();
    // The pace is the server's again: a change made on the web is no edit of this machine.
    world.show({ stories: [story({}, { chapterPrice: 90, perTurn: 4 })] });
    expect(unsaved()).toBeNull();
    expect(field('Mỗi lượt').value).toBe('4');
  });

  // The count is as old as the last refresh: the server may have posted since.
  it.each([120, 0])('asks before another split, also when %i chapters are known to be on TTC', async (originalsOnTtc) => {
    const world = open({ story: story({ originalsOnTtc }) });
    edit({ maxWords: 1500 });
    await press('Lưu lên server');
    expect(says(RESPLIT)).toBe(true);
    expect(world.saveSettings).not.toHaveBeenCalled();
    await press('Thôi');
    expect(says(RESPLIT)).toBe(false);
    await press('Lưu lên server');
    await press('Vẫn lưu');
    expect(world.saveSettings).toHaveBeenCalledTimes(1);
  });

  it('forgets that question once the split is back to what it was', async () => {
    const world = open({ story: story() });
    edit({ maxWords: 1500 });
    await press('Lưu lên server');
    edit({ maxWords: 1700 }, { chapterPrice: 90 });
    expect(says(RESPLIT)).toBe(false);
    edit({ maxWords: 1400 });
    expect(says(RESPLIT)).toBe(false);
    expect(world.saveSettings).not.toHaveBeenCalled();
  });

  it.each<[keyof StorySettings, PerBookSettings['splitter'], PerBookSettings['ttcUploader']]>([
    ['enableSplit', {}, { enableSplit: false }],
    ['maxWords', { maxWords: 1500 }, {}],
    ['minWords', { minWords: 900 }, {}],
    ['roundUp', { roundUp: true }, {}],
    ['splitFromChapter', {}, { splitFromChapter: 2 }],
    ['skipChapters', {}, { skipChapters: 1 }],
    ['skipShortChapters', {}, { skipShortChapters: true }],
  ])('asks for %s, next to a price as well', async (_field, splitter, ttcUploader) => {
    const world = open({ story: story({ originalsOnTtc: 0 }) });
    edit(splitter, { ...ttcUploader, chapterPrice: 90 });
    await press('Lưu lên server');
    expect(alerts()).toEqual([RESPLIT]);
    expect(world.saveSettings).not.toHaveBeenCalled();
  });

  it('keeps the edits when they cannot be saved', async () => {
    const world = open({ story: story() });
    world.saveSettings.mockRejectedValueOnce(new BoardApiError(401, 'unauthorized', 'Unauthorized'));
    type('Mỗi lượt', '2');
    await press('Lưu lên server');
    expect(alerts()).toEqual([expect.stringMatching(/^Server không nhận API key này/)]);
    expect(unsaved()).toBe('Chưa lưu: Mỗi lượt 1 → 2');
  });

  it('puts them all back', async () => {
    const world = open({ story: story() });
    world.undoSettings.mockImplementationOnce(() => settings.updateBookSettings(7, 'splitter', { maxWords: 1700 }));
    edit({ maxWords: 1500 });
    type('Mỗi lượt', '2');
    await press('Hoàn tác');
    expect(world.undoSettings.mock.calls).toEqual([[7]]);
    expect(unsaved()).toBeNull();
    expect(field('Mỗi lượt').value).toBe('1');
    expect(world.called()).toEqual(['undoSettings']);
  });
});

describe('BoardBookControls: when the server cannot be asked', () => {
  it('shows the last known state, and says so', () => {
    open({ story: story(), snapshot: { error: 'Không kết nối được server nổi bảng: hết giờ.' } });
    expect(says(STALE)).toBe(true);
    expect(says('Không kết nối được server nổi bảng: hết giờ.')).toBe(true);
    expect(says('120/450 chương gốc đã lên TTC')).toBe(true);
    // It may answer the next time: the story stays linked.
    expect(buttons()).not.toContain('Bỏ liên kết trên máy này');
    expect(enabled()).toContain('Tạm dừng');
  });

  it.each<[string, World]>([
    ['in the list', { story: story() }],
    ['not in the list', { lock: MAYBE }],
  ])('says how to unlink a locked story %s when the server stays away', (_name, world) => {
    open({ ...world, snapshot: { error: 'Không kết nối được server nổi bảng: hết giờ.' } });
    expect(says(/xóa API key ở Cài đặt → Server nổi bảng/)).toBe(true);
    expect(buttons()).not.toContain('Bỏ liên kết trên máy này');
  });

  it.each<[string, World]>([
    ['the server answers', { story: story() }],
    ['nothing is linked', { snapshot: { error: 'Không kết nối được server nổi bảng: hết giờ.' } }],
    ['the button is there already', { story: story(), snapshot: { keyRefused: true, error: 'Server không nhận API key này' } }],
  ])('does not say so when %s', (_name, world) => {
    open(world);
    expect(says(/xóa API key ở Cài đặt/)).toBe(false);
  });

  it('explains a lock on a story that is not in the list, and can ask the server again', async () => {
    const world = open({ lock: MAYBE });
    expect(says(MAYBE)).toBe(true);
    expect(buttons()).toEqual(['Hỏi lại server']);
    const asking = deferred<void>();
    world.refresh.mockReturnValueOnce(asking.promise);
    await press('Hỏi lại server');
    expect(says('Đang hỏi server')).toBe(true);
    expect(enabled()).toEqual([]);
    // It is there after all.
    world.show({ stories: [story()] });
    asking.resolve();
    await settle();
    expect(world.called()).toEqual(['refresh']);
    expect(enabled()).toContain('Đẩy chương mới');
  });

  it('does not offer to ask while the story is on its way there', () => {
    open({ lock: 'đang đưa lên', snapshot: { busyBooks: [7] } });
    expect([says('đang đưa lên'), says(QUEUED)]).toEqual([true, true]);
    expect(buttons()).toEqual([]);
  });

  const noKey: [string, Partial<BoardSnapshot>, string][] = [
    ['no key', { configured: false }, 'Chưa có API key của server'],
    ['a refused key', { keyRefused: true, error: 'Server không nhận API key này' }, STALE],
  ];
  const locked: [string, World][] = [
    ['in the list', { story: story() }],
    ['not in the list', { lock: MAYBE }],
  ];
  it.each(noKey.flatMap(([key, snapshot, note]) => locked.map(([where, world]) => ({ key, where, snapshot, note, world }))))(
    'can unlink a locked story $where with $key',
    async ({ snapshot, note, world }) => {
      const { forget, called } = open({ ...world, snapshot });
      expect(says(note)).toBe(true);
      expect(says(/Server có thể vẫn đang đăng truyện này/)).toBe(true);
      expect(says(MAYBE)).toBe(world.lock === MAYBE);
      expect(buttons().filter((name) => name !== 'Mở trên web')).toEqual(['Mở Cài đặt', 'Bỏ liên kết trên máy này']);
      await press('Bỏ liên kết trên máy này');
      expect(forget.mock.calls).toEqual([[7]]);
      expect(called()).toEqual(['forget']);
    },
  );

  it('cannot save without a key, but can undo', () => {
    open({ story: story(), snapshot: { configured: false } });
    edit({ maxWords: 1500 });
    expect(unsaved()).toBe('Chưa lưu: Max 1700 → 1500');
    expect(button('Lưu lên server').disabled).toBe(true);
    expect(reason('Lưu lên server')).toContain('Chưa có API key của server');
    expect(button('Hoàn tác').disabled).toBe(false);
    expect(field('Mỗi lượt').disabled).toBe(true);
  });
});

describe('BoardBookControls: an action that ends after the user left', () => {
  const failure = () => new BoardApiError(0, 'network', 'Không kết nối được server nổi bảng');

  /** Press, leave before the engine answers, then let it answer. */
  async function leaveDuring(world: ReturnType<typeof open>, name: string, finish: () => void) {
    await press(name);
    world.unmount();
    finish();
    await settle();
    return notifyUser.mock.calls;
  }

  it('tells that a push failed', async () => {
    const world = open({ story: story() });
    const pushing = deferred<{ sent: number; total: number }>();
    world.push.mockReturnValueOnce(pushing.promise);
    expect(await leaveDuring(world, 'Đẩy chương mới', () => pushing.reject(failure()))).toEqual([
      ['Nổi bảng qua server: chưa xong', '“Truyện A”: Không kết nối được server nổi bảng'],
    ]);
  });

  it.each<[string, boolean, string, string]>([
    ['worked', true, 'Nổi bảng qua server', 'Đã đưa truyện lên server'],
    ['failed', false, 'Nổi bảng qua server: chưa xong', 'Không kết nối được server nổi bảng'],
  ])('tells that a launch %s', async (_name, works, title, text) => {
    const world = open();
    const launching = deferred<void>();
    world.launch.mockReturnValueOnce(launching.promise);
    const told = await leaveDuring(world, 'Đưa lên server', () => (works ? launching.resolve() : launching.reject(failure())));
    expect(told).toEqual([[title, `“Truyện A”: ${text}`]]);
  });

  it.each<[string, World]>([
    ['Đẩy chương mới', { story: story() }],
    ['Đưa lên server', {}],
  ])('tells that "%s" needs an answer, and sends nothing', async (name, first) => {
    const world = open(first);
    const checking = deferred<FolderCheck>();
    world.check.mockReturnValueOnce(checking.promise);
    const risky = ready({ overwrite: OVERWRITE, shrink: { from: 10, to: 6 } });
    expect(await leaveDuring(world, name, () => checking.resolve(risky))).toEqual([
      [
        'Nổi bảng qua server: cần xác nhận',
        '“Truyện A”: Chương 2–5 trên TTC khác với folder và sẽ bị ghi đè. Folder chỉ có 6 chương, server đang giữ 10. Chưa đẩy gì lên server: mở truyện để xác nhận.',
      ],
    ]);
    expect(world.called()).toEqual(['check']);
  });

  it('tells that the folder cannot be used', async () => {
    const world = open({ story: story() });
    const checking = deferred<FolderCheck>();
    world.check.mockReturnValueOnce(checking.promise);
    const finish = () => checking.resolve({ kind: 'invalid', reason: 'Folder không có file .txt' });
    expect(await leaveDuring(world, 'Đẩy chương mới', finish)).toEqual([
      ['Nổi bảng qua server: chưa xong', '“Truyện A”: Folder không có file .txt'],
    ]);
  });

  it('tells that a pause failed, and nothing when it worked', async () => {
    const world = open({ story: story() });
    const pausing = deferred<void>();
    world.pause.mockReturnValueOnce(pausing.promise);
    expect(await leaveDuring(world, 'Tạm dừng', () => pausing.reject(failure()))).toHaveLength(1);

    notifyUser.mockClear();
    const again = open({ story: story() });
    const second = deferred<void>();
    again.pause.mockReturnValueOnce(second.promise);
    expect(await leaveDuring(again, 'Tạm dừng', () => second.resolve())).toEqual([]);
  });
});
