import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type PerBookSettings } from '@/features/settings/types';
import type { TtcAccountInfo } from '../types';
import type { BoardClient } from './client';
import { bookSections, diffSettings, sharedFromApp, type BoardState } from './boardState';
import { BoardEngine, REFRESH_MS, type BoardDeps } from './boardEngine';
import { BoardApiError, type AccountView, type StorySettings, type StoryView } from './types';

const LOCKED = 'Truyện đang nổi bảng qua server: bấm "Gỡ khỏi server" để đăng cách khác';

const SERVER: StorySettings = {
  enableSplit: true,
  maxWords: 1700,
  minWords: 1000,
  roundUp: false,
  splitFromChapter: 1,
  skipChapters: 0,
  chapterPrice: 0,
  vipFromChapter: 51,
  vipMinWords: 1450,
  unlockTimer: '',
  initialBatch: 100,
  perTurn: 1,
};

/** Story of TTC book `bookId`; its id on the server is another number. */
const story = (bookId: number, patch: Partial<StoryView> = {}, settings: Partial<StorySettings> = {}): StoryView => ({
  id: bookId + 100,
  title: `Truyện ${bookId}`,
  ttcBookId: bookId,
  account: 'u',
  accountStatus: 'ok',
  status: 'running',
  nextTurnAt: null,
  lastBoardPostAt: null,
  ttcLastChapter: 0,
  originalsOnTtc: 0,
  originalsTotal: 0,
  partsTotal: 0,
  partsStale: false,
  lastError: null,
  failCount: 0,
  ...patch,
  settings: { ...SERVER, ...settings },
});

const account = (patch: Partial<AccountView> = {}): AccountView => ({
  username: 'u',
  displayName: 'U',
  status: 'ok',
  loggedInAt: 1000,
  expiresAt: 0,
  ...patch,
});

const login = (loggedInAt: number | null, patch: Partial<TtcAccountInfo> = {}): TtcAccountInfo => ({
  username: 'u',
  displayName: 'U',
  needsLogin: false,
  loggedInAt,
  ...patch,
});

const network = () => new BoardApiError(0, 'network', 'Không kết nối được server nổi bảng: hết giờ.');
const unauthorized = () => new BoardApiError(401, 'unauthorized', 'Unauthorized');
const rejected = () => new BoardApiError(400, 'cookie_rejected', 'TTC không nhận cookie này');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The ten fields a story shares with the app, as `writeBookSettings` gets them on first sight. */
const shared = (settings: Partial<StorySettings> = {}) => {
  const all: Partial<StorySettings> = { ...SERVER, ...settings };
  delete all.initialBatch;
  delete all.perTurn;
  return all;
};

/** Let every promise that can settle do so. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A fake server, the TTC logins of this machine and its settings. */
function makeWorld(saved: Partial<BoardState> | null = null) {
  const server = { stories: [] as StoryView[], accounts: [] as AccountView[] };
  const books: Record<number, PerBookSettings> = {};
  const timers: { ms: number; fn: () => void; live: boolean }[] = [];
  const world = {
    now: 5_000_000,
    key: 'me:secret-key',
    saved: saved ? JSON.stringify(saved) : null,
    server,
    logins: [] as TtcAccountInfo[],
    localAccounts: vi.fn<BoardDeps['localAccounts']>(async (): Promise<TtcAccountInfo[]> => world.logins),
    /** The settings of every book that has none of its own. */
    global: DEFAULT_SETTINGS as AppSettings,
    settingsFor: (bookId: number): AppSettings => ({
      ...world.global,
      splitter: { ...world.global.splitter, ...books[bookId]?.splitter },
      ttcUploader: { ...world.global.ttcUploader, ...books[bookId]?.ttcUploader },
    }),
    /** Waits of the timers that are still set. */
    waiting: () => timers.filter((t) => t.live).map((t) => t.ms),
    /** The time of the one timer that is set has come. */
    fire: async () => {
      const [timer, ...others] = timers.filter((t) => t.live);
      expect(others).toEqual([]);
      timer.live = false;
      timer.fn();
      await settle();
    },
    overview: vi.fn<BoardClient['overview']>(async () => structuredClone(server)),
    /** The server takes the cookie and, like the real one, lists the account as `ok`. */
    syncAccount: vi.fn<BoardClient['syncAccount']>(async (_key, username) => {
      const answer = account({ username, loggedInAt: world.logins.find((l) => l.username === username)?.loggedInAt ?? world.now });
      server.accounts = server.accounts.map((a) => (a.username === username ? answer : a));
      server.stories = server.stories.map((s) => (s.account === username ? { ...s, accountStatus: 'ok' as const } : s));
      return answer;
    }),
    save: vi.fn((json: string) => {
      world.saved = json;
    }),
    notify: vi.fn<BoardDeps['notify']>(),
    writeBookSettings: vi.fn<BoardDeps['writeBookSettings']>((bookId, patch) => {
      const sections = bookSections(patch);
      books[bookId] = {
        splitter: { ...books[bookId]?.splitter, ...sections.splitter },
        ttcUploader: { ...books[bookId]?.ttcUploader, ...sections.ttcUploader },
      };
    }),
    /** What the user types in the toolbar of a story. */
    edit: (bookId: number, splitter: PerBookSettings['splitter']) => {
      books[bookId] = { ...books[bookId], splitter: { ...books[bookId]?.splitter, ...splitter } };
    },
    state: () => JSON.parse(world.saved!) as BoardState,
    start: () => {
      const engine = new BoardEngine(deps);
      engine.start();
      return engine;
    },
  };
  const unused = () => Promise.reject(new Error('not expected'));
  const deps: BoardDeps = {
    now: () => world.now,
    load: () => world.saved,
    save: (json) => world.save(json),
    apiKey: () => world.key,
    client: {
      me: unused,
      createStory: unused,
      updateSettings: unused,
      storyAction: unused,
      removeStory: unused,
      push: unused,
      overview: (key) => world.overview(key),
      syncAccount: (key, username) => world.syncAccount(key, username),
    },
    localAccounts: () => world.localAccounts(),
    settingsFor: (bookId) => world.settingsFor(bookId),
    writeBookSettings: (bookId, patch) => world.writeBookSettings(bookId, patch),
    notify: (title, body) => world.notify(title, body),
    schedule: (fn, ms) => {
      const timer = { ms, fn, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
  };
  return world;
}

describe('BoardEngine: the list of stories', () => {
  it('asks nothing without a key, and still locks the stories it knows', async () => {
    const world = makeWorld({ stories: [story(7)], accounts: [account({ status: 'needs_login' })] });
    world.key = '';
    world.logins = [login(2000)];
    const engine = world.start();
    await engine.refresh();
    await engine.accountsChanged();

    expect(world.overview).not.toHaveBeenCalled();
    expect(world.syncAccount).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toMatchObject({ configured: false, error: null, refreshedAt: null });
    expect(engine.lockReason(7)).toBe(LOCKED);

    // A key is pasted: asked at once.
    world.key = 'me:secret-key';
    engine.keyChanged();
    expect(engine.getSnapshot().configured).toBe(true);
    await settle();
    expect(world.overview.mock.calls).toEqual([['me:secret-key']]);
  });

  it('keeps the stories of the last run when the server does not answer', async () => {
    const world = makeWorld({ stories: [story(7)] });
    world.overview.mockRejectedValueOnce(network());
    const engine = world.start();
    await engine.refresh();

    expect(engine.storyOf(7)?.title).toBe('Truyện 7');
    expect(engine.lockReason(7)).toBe(LOCKED);
    expect(engine.lockReason(8)).toBeNull();
    expect(engine.getSnapshot()).toMatchObject({ error: network().message, keyRefused: false, refreshedAt: null });
    expect(world.waiting()).toEqual([REFRESH_MS]);

    world.overview.mockRejectedValueOnce(unauthorized());
    await engine.refresh();
    expect(engine.getSnapshot().keyRefused).toBe(true);
    expect(engine.getSnapshot().error).toContain('Server không nhận API key này');
    expect(engine.lockReason(7)).toBe(LOCKED);

    // What the server said about the old key is not true of the next one.
    world.server.stories = [story(7)];
    world.key = 'other:key';
    engine.keyChanged();
    expect(engine.getSnapshot()).toMatchObject({ error: null, keyRefused: false, refreshedAt: null });
    await settle();
    expect(engine.getSnapshot()).toMatchObject({ error: null, refreshedAt: world.now });
  });

  it('saves the answer, takes the settings of the server and asks again later', async () => {
    const world = makeWorld();
    world.server.stories = [story(7, {}, { maxWords: 2000, chapterPrice: 90 }), story(8)];
    world.server.accounts = [account()];
    const engine = world.start();
    expect(world.waiting()).toEqual([0]);
    const changes = vi.fn();
    engine.subscribe(changes);
    await engine.refresh();

    expect(world.state()).toEqual({ stories: world.server.stories, accounts: world.server.accounts, pushed: {}, alerted: [] });
    expect(world.writeBookSettings.mock.calls).toEqual([
      [7, shared({ maxWords: 2000, chapterPrice: 90 })],
      [8, shared()],
    ]);
    expect(engine.getSnapshot()).toMatchObject({ configured: true, stories: world.server.stories, accounts: world.server.accounts });
    expect(changes).toHaveBeenCalled();
    expect(world.waiting()).toEqual([REFRESH_MS]);
    // Nothing of the key is kept.
    expect(world.saved + JSON.stringify(engine.getSnapshot())).not.toContain('secret-key');
  });

  it('keeps an unsaved edit, also one made offline before a restart', async () => {
    const world = makeWorld();
    world.server.stories = [story(7)];
    const first = world.start();
    await first.refresh();
    first.stop();
    world.writeBookSettings.mockClear();

    world.edit(7, { maxWords: 1500 });
    world.server.stories = [story(7, {}, { maxWords: 2000, minWords: 900 })];
    const engine = world.start();
    await engine.refresh();
    expect(world.writeBookSettings.mock.calls).toEqual([[7, { minWords: 900 }]]);
    expect(world.settingsFor(7).splitter).toMatchObject({ maxWords: 1500, minWords: 900 });

    await engine.refresh();
    expect(world.settingsFor(7).splitter.maxWords).toBe(1500);
  });

  it('does not take a later change of the global settings for an edit of the story', async () => {
    const world = makeWorld();
    world.server.stories = [story(7)];
    const engine = world.start();
    await engine.refresh();
    world.global = {
      ...DEFAULT_SETTINGS,
      splitter: { maxWords: 3000, minWords: 1, roundUp: true },
      ttcUploader: { ...DEFAULT_SETTINGS.ttcUploader, chapterPrice: 90 },
    };
    await engine.refresh();
    expect(diffSettings(engine.storyOf(7)!.settings, sharedFromApp(world.settingsFor(7)))).toEqual({});
  });

  it('asks when the app starts, and every REFRESH_MS from then on', async () => {
    const world = makeWorld();
    world.start();
    expect(world.waiting()).toEqual([0]);
    await world.fire();
    expect(world.overview).toHaveBeenCalledTimes(1);
    expect(world.waiting()).toEqual([REFRESH_MS]);
    world.overview.mockRejectedValueOnce(network());
    await world.fire();
    await world.fire();
    expect(world.overview).toHaveBeenCalledTimes(3);
    expect(world.waiting()).toEqual([REFRESH_MS]);
  });

  it('unlocks a story that was removed on the web', async () => {
    const world = makeWorld({ stories: [story(7), story(8)], pushed: { 7: 'a', 8: 'b' } });
    world.server.stories = [story(8)];
    const engine = world.start();
    await engine.refresh();
    expect(engine.lockReason(7)).toBeNull();
    expect(engine.lockReason(8)).toBe(LOCKED);
    expect(world.state().pushed).toEqual({ 8: 'b' });
  });
});

describe('BoardEngine: answers that come too late', () => {
  it('drops an answer older than another change of the list, and asks once more', async () => {
    const world = makeWorld({ stories: [story(7), story(8)] });
    world.overview.mockRejectedValueOnce(unauthorized());
    const engine = world.start();
    await engine.refresh();

    const late = deferred<{ stories: StoryView[]; accounts: AccountView[] }>();
    world.overview.mockReturnValueOnce(late.promise);
    world.server.stories = [story(8)];
    const done = engine.refresh();
    engine.forget(7);
    const asked = world.overview.mock.calls.length;
    late.resolve({ stories: [story(7), story(8)], accounts: [] });
    await done;

    expect(engine.storyOf(7)).toBeUndefined();
    expect(world.overview.mock.calls.length).toBe(asked + 1);
    expect(engine.getSnapshot()).toMatchObject({ error: null, refreshedAt: world.now });
    expect(world.waiting()).toEqual([REFRESH_MS]);
  });

  /** An answer made out of date by a login that the server takes while it is on its way. */
  const outdatedAnswer = (world: ReturnType<typeof makeWorld>, engine: BoardEngine) => async () => {
    world.logins = [login((world.logins[0]?.loggedInAt ?? 1000) + 1000)];
    await engine.accountsChanged();
    return { stories: [], accounts: [account()] };
  };

  it('does not chase a list that keeps changing: it says so and tries later', async () => {
    const world = makeWorld();
    world.server.stories = [story(7)];
    world.server.accounts = [account()];
    const engine = world.start();
    await engine.refresh();
    world.overview.mockClear();

    const outdated = outdatedAnswer(world, engine);
    world.overview.mockImplementationOnce(outdated).mockImplementationOnce(outdated);
    await engine.refresh();
    expect(world.overview).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot()).toMatchObject({ accounts: [account({ loggedInAt: 3000 })], keyRefused: false });
    expect(engine.getSnapshot().error).toContain('Chưa cập nhật được');
    expect(engine.lockReason(7)).toBe(LOCKED);
    expect(world.waiting()).toEqual([REFRESH_MS]);

    await engine.refresh();
    expect(engine.getSnapshot().error).toBeNull();
  });

  it('gives each caller a list at least as recent as its call', async () => {
    const world = makeWorld();
    world.server.accounts = [account()];
    const engine = world.start();
    await engine.refresh();
    world.overview.mockClear();

    const outdated = outdatedAnswer(world, engine);
    let second: Promise<void> | undefined;
    world.overview
      .mockImplementationOnce(outdated)
      // The second question for the first caller fails; another caller comes meanwhile…
      .mockImplementationOnce(async () => {
        second = engine.refresh();
        world.server.stories = [story(7)];
        throw network();
      })
      // …and the answer for that one is out of date as well.
      .mockImplementationOnce(outdated);
    await engine.refresh();
    await second;
    expect(world.overview).toHaveBeenCalledTimes(4);
    expect(engine.storyOf(7)).toBeDefined();
    expect(engine.getSnapshot().error).toBeNull();
  });

  it('asks twice for a caller who came while an answer went out of date', async () => {
    const world = makeWorld();
    world.server.accounts = [account()];
    const engine = world.start();
    await engine.refresh();
    world.overview.mockClear();

    const outdated = outdatedAnswer(world, engine);
    const called = deferred<void>();
    world.overview
      .mockImplementationOnce(async () => {
        await called.promise;
        return outdated();
      })
      .mockImplementationOnce(outdated);
    world.server.stories = [story(7)];
    const first = engine.refresh();
    const second = engine.refresh();
    called.resolve();
    await Promise.all([first, second]);
    expect(world.overview).toHaveBeenCalledTimes(3);
    expect(engine.storyOf(7)).toBeDefined();
    expect(engine.getSnapshot().error).toBeNull();
  });

  it('drops the answer, or the failure, of a key that was replaced', async () => {
    const world = makeWorld();
    const late = deferred<{ stories: StoryView[]; accounts: AccountView[] }>();
    world.overview.mockReturnValueOnce(late.promise);
    const engine = world.start();
    const done = engine.refresh();
    world.key = 'other:key';
    engine.keyChanged();
    world.server.stories = [story(8)];
    late.resolve({ stories: [story(7, {}, { maxWords: 2000 })], accounts: [] });
    await done;
    expect(world.overview.mock.calls).toEqual([['me:secret-key'], ['other:key']]);
    expect(engine.getSnapshot().stories.map((s) => s.ttcBookId)).toEqual([8]);
    expect(world.writeBookSettings.mock.calls.map(([bookId]) => bookId)).toEqual([8]);
    expect(engine.getSnapshot().refreshedAt).toBe(world.now);

    const refused = deferred<never>();
    world.overview.mockReturnValueOnce(refused.promise);
    const again = engine.refresh();
    world.key = '';
    engine.keyChanged();
    refused.reject(unauthorized());
    await again;
    expect(world.overview).toHaveBeenCalledTimes(3);
    expect(engine.getSnapshot()).toMatchObject({ configured: false, error: null, keyRefused: false, refreshedAt: null });
    expect(engine.lockReason(8)).toBe(LOCKED);
    expect(world.waiting()).toEqual([]);
  });

  it('starts over with the new key when it changes during the cookie sync', async () => {
    const world = makeWorld();
    world.server.stories = [story(7, { status: 'error' })];
    world.server.accounts = [account()];
    world.logins = [login(2000)];
    const late = deferred<AccountView>();
    world.syncAccount.mockReturnValueOnce(late.promise);
    const engine = world.start();
    const done = engine.refresh();
    await settle();
    expect(world.syncAccount).toHaveBeenCalledTimes(1);

    world.key = 'other:key';
    world.server.stories = [];
    engine.keyChanged();
    late.resolve(account({ loggedInAt: 2000 }));
    await done;
    expect(world.overview.mock.calls).toEqual([['me:secret-key'], ['other:key']]);
    // Neither the alerts of the old user, nor its attempt, count for the new one.
    expect(world.notify).not.toHaveBeenCalled();
    expect(world.syncAccount.mock.calls).toEqual([['me:secret-key', 'u'], ['other:key', 'u']]);
    expect(engine.getSnapshot()).toMatchObject({ stories: [], accounts: [account({ loggedInAt: 2000 })] });
  });

  it('writes and schedules nothing once stopped', async () => {
    const world = makeWorld({ stories: [story(7)] });
    const late = deferred<{ stories: StoryView[]; accounts: AccountView[] }>();
    world.overview.mockReturnValueOnce(late.promise);
    const engine = world.start();
    const done = engine.refresh();
    engine.stop();
    late.resolve({ stories: [story(8, { status: 'error' }, { maxWords: 2000 })], accounts: [] });
    await done;
    expect(world.save).not.toHaveBeenCalled();
    expect(world.writeBookSettings).not.toHaveBeenCalled();
    expect(world.notify).not.toHaveBeenCalled();
    expect(world.waiting()).toEqual([]);
    expect(engine.storyOf(7)).toBeDefined();

    // Same when it is stopped while a cookie is on its way.
    world.server.accounts = [account({ status: 'needs_login' })];
    world.logins = [login(2000)];
    const cookie = deferred<AccountView>();
    world.syncAccount.mockReturnValueOnce(cookie.promise);
    engine.start();
    const second = engine.refresh();
    await settle();
    engine.stop();
    world.save.mockClear();
    cookie.resolve(account({ loggedInAt: 2000 }));
    await second;
    expect(world.save).not.toHaveBeenCalled();
    expect(world.notify).not.toHaveBeenCalled();
    expect(world.waiting()).toEqual([]);
  });

  it('never runs two refreshes side by side: calls during one ask once more after it', async () => {
    const world = makeWorld();
    const late = deferred<{ stories: StoryView[]; accounts: AccountView[] }>();
    world.overview.mockReturnValueOnce(late.promise);
    const engine = world.start();
    const calls = [engine.refresh(), engine.refresh(), engine.refresh()];
    await settle();
    expect(world.overview).toHaveBeenCalledTimes(1);
    expect(world.waiting()).toEqual([]);

    world.server.stories = [story(7)];
    late.resolve({ stories: [], accounts: [] });
    await Promise.all(calls);
    expect(world.overview).toHaveBeenCalledTimes(2);
    expect(engine.storyOf(7)).toBeDefined();
    expect(world.waiting()).toEqual([REFRESH_MS]);
  });

  it.each([[{}], [null], [{ stories: [], accounts: null }], [{ stories: 'x', accounts: [] }]])(
    'keeps its lists and says so in Vietnamese when the answer is %j',
    async (answer) => {
      const world = makeWorld({ stories: [story(7)] });
      world.overview.mockResolvedValueOnce(answer as unknown as Awaited<ReturnType<BoardClient['overview']>>);
      const engine = world.start();
      await engine.refresh();
      expect(engine.getSnapshot()).toMatchObject({
        error: 'Server nổi bảng trả danh sách truyện không đọc được.',
        keyRefused: false,
        refreshedAt: null,
      });
      expect(engine.lockReason(7)).toBe(LOCKED);
      expect(world.waiting()).toEqual([REFRESH_MS]);
    },
  );
});

describe('BoardEngine: TTC cookies', () => {
  it.each<[string, AccountView[], TtcAccountInfo[], boolean]>([
    ['ok 1000, machine 2000', [account()], [login(2000)], true],
    ['ok 2000, machine 2000', [account({ loggedInAt: 2000 })], [login(2000)], false],
    ['ok 2000, machine unknown', [account({ loggedInAt: 2000 })], [login(null)], false],
    ['needs login, machine newer', [account({ status: 'needs_login' })], [login(2000)], true],
    ['needs login, machine the same', [account({ status: 'needs_login' })], [login(1000)], true],
    ['needs login, machine unknown', [account({ status: 'needs_login' })], [login(null)], true],
    ['needs login, machine too', [account({ status: 'needs_login' })], [login(2000, { needsLogin: true })], false],
    ['needs login, machine without the account', [account({ status: 'needs_login' })], [login(2000, { username: 'v' })], false],
    ['account unknown to the server', [], [login(2000)], false],
  ])('%s', async (_name, onServer, onMachine, pushed) => {
    for (const how of ['refresh', 'accountsChanged'] as const) {
      const world = makeWorld();
      world.server.accounts = onServer;
      const engine = world.start();
      // The account list comes first; the logins of this machine change after it.
      if (how === 'accountsChanged') await engine.refresh();
      expect(world.syncAccount).not.toHaveBeenCalled();
      world.logins = onMachine;
      await engine[how]();
      expect(world.syncAccount.mock.calls).toEqual(pushed ? [['me:secret-key', 'u']] : []);
      if (pushed) expect(engine.getSnapshot().accounts).toEqual([account({ loggedInAt: onMachine[0].loggedInAt ?? world.now })]);
    }
  });

  it('syncs a new login without asking for the list', async () => {
    const world = makeWorld();
    world.server.stories = [story(7, { accountStatus: 'needs_login' })];
    world.server.accounts = [account({ status: 'needs_login' })];
    world.logins = [login(1000, { needsLogin: true })];
    const engine = world.start();
    await engine.refresh();
    expect(world.syncAccount).not.toHaveBeenCalled();
    expect(engine.getSnapshot().alerts.map((a) => a.key)).toEqual(['account:u']);

    world.logins = [login(3000)];
    await engine.accountsChanged();
    expect(world.overview).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toMatchObject({ accounts: [account({ loggedInAt: 3000 })], alerts: [] });
    expect(engine.storyOf(7)?.accountStatus).toBe('ok');
    expect(world.state().accounts).toEqual([account({ loggedInAt: 3000 })]);
  });

  it('tries each login once, accepted or refused', async () => {
    const world = makeWorld();
    world.server.accounts = [account({ status: 'needs_login' })];
    world.logins = [login(2000)];
    world.syncAccount.mockRejectedValueOnce(rejected());
    const engine = world.start();
    await engine.refresh();
    await engine.refresh();
    await engine.accountsChanged();
    expect(world.syncAccount).toHaveBeenCalledTimes(1);

    // A new login is a new attempt; accepted, then found dead again by the server.
    world.logins = [login(3000)];
    await engine.accountsChanged();
    expect(world.syncAccount).toHaveBeenCalledTimes(2);
    world.server.accounts = [account({ status: 'needs_login', loggedInAt: 3000 })];
    await engine.refresh();
    expect(world.syncAccount).toHaveBeenCalledTimes(2);

    // Another run of the app tries again.
    engine.stop();
    await world.start().refresh();
    expect(world.syncAccount).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['network error', network()],
    ['502', new BoardApiError(502, 'ttc_unavailable', 'x')],
    ['lost reply', new BoardApiError(400, 'network', 'x')],
    ['unreadable reply', new BoardApiError(403, 'bad_response', 'x')],
    ['refused key', unauthorized()],
  ])('does not count as an attempt: %s', async (_name, failure) => {
    const world = makeWorld();
    world.server.accounts = [account()];
    world.logins = [login(2000)];
    world.syncAccount.mockRejectedValueOnce(failure);
    const engine = world.start();
    await engine.refresh();
    expect(engine.getSnapshot().error).toBeNull();
    await engine.refresh();
    expect(world.syncAccount).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot().accounts[0].loggedInAt).toBe(2000);
  });

  it('pushes one cookie once when a refresh and an account change meet, and raises no false alert', async () => {
    const world = makeWorld();
    world.server.accounts = [account()];
    const engine = world.start();
    await engine.refresh();

    world.server.accounts = [account({ status: 'needs_login' })];
    world.logins = [login(2000)];
    const cookie = deferred<AccountView>();
    world.syncAccount.mockReturnValueOnce(cookie.promise);
    const synced = engine.accountsChanged();
    const refreshed = engine.refresh();
    await settle();
    // The list came in before the server had the cookie.
    expect(engine.getSnapshot()).toMatchObject({ accounts: [account({ status: 'needs_login' })], alerts: [] });
    cookie.resolve(account({ loggedInAt: 2000 }));
    await Promise.all([synced, refreshed]);
    expect(world.syncAccount).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toMatchObject({ accounts: [account({ loggedInAt: 2000 })], alerts: [] });
    expect(world.notify).not.toHaveBeenCalled();
  });

  it('drops a list asked before the server took the cookie', async () => {
    const world = makeWorld();
    world.server.accounts = [account()];
    const engine = world.start();
    await engine.refresh();
    world.overview.mockClear();

    const late = deferred<{ stories: StoryView[]; accounts: AccountView[] }>();
    world.overview.mockReturnValueOnce(late.promise);
    world.logins = [login(2000)];
    const refreshed = engine.refresh();
    await engine.accountsChanged();
    late.resolve({ stories: [], accounts: [account({ status: 'needs_login' })] });
    await refreshed;
    expect(world.overview).toHaveBeenCalledTimes(2);
    expect(world.syncAccount).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toMatchObject({ accounts: [account({ loggedInAt: 2000 })], alerts: [] });
    expect(world.notify).not.toHaveBeenCalled();
  });

  it('gives no cookie to a key before knowing its accounts, also after a restart', async () => {
    const world = makeWorld();
    world.server.accounts = [account()];
    world.logins = [login(1000)];
    const first = world.start();
    await first.refresh();

    // Another user's key, and the server does not answer.
    world.key = 'other:key';
    world.overview.mockRejectedValueOnce(network());
    first.keyChanged();
    await settle();
    world.logins = [login(2000)];
    await first.accountsChanged();
    first.stop();

    // The saved accounts are still those of the first key.
    const engine = world.start();
    expect(engine.getSnapshot().accounts).toEqual([account()]);
    await engine.accountsChanged();
    expect(world.syncAccount).not.toHaveBeenCalled();

    world.server.accounts = [];
    await engine.refresh();
    await engine.accountsChanged();
    expect(world.syncAccount).not.toHaveBeenCalled();
  });

  it('offers a refused login again under a new key', async () => {
    const world = makeWorld();
    world.server.accounts = [account({ status: 'needs_login' })];
    world.logins = [login(2000)];
    world.syncAccount.mockRejectedValueOnce(rejected());
    const engine = world.start();
    await engine.refresh();
    world.key = 'other:key';
    engine.keyChanged();
    await settle();
    expect(world.syncAccount.mock.calls).toEqual([['me:secret-key', 'u'], ['other:key', 'u']]);
  });

  it('goes on after the logins of this machine could not be read', async () => {
    const world = makeWorld();
    world.server.accounts = [account()];
    world.logins = [login(2000)];
    world.localAccounts.mockRejectedValueOnce(new Error('ipc'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = world.start();
    await engine.refresh();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
    expect(engine.getSnapshot()).toMatchObject({ error: null, refreshedAt: world.now });
    await engine.accountsChanged();
    expect(world.syncAccount).toHaveBeenCalledTimes(1);
  });
});

describe('BoardEngine: alerts', () => {
  it('raises no alert for a cookie it could renew', async () => {
    const world = makeWorld();
    world.server.accounts = [account({ status: 'needs_login' })];
    world.logins = [login(2000)];
    const engine = world.start();
    const seen: number[] = [];
    engine.subscribe(() => seen.push(engine.getSnapshot().alerts.length));
    await engine.refresh();
    expect(Math.max(...seen)).toBe(0);
    expect(world.notify).not.toHaveBeenCalled();
  });

  it('waits for a login made while the cookies were synced', async () => {
    const world = makeWorld();
    world.server.accounts = [account({ status: 'needs_login' })];
    const before = deferred<TtcAccountInfo[]>();
    world.localAccounts.mockReturnValueOnce(before.promise);
    const engine = world.start();
    const refreshed = engine.refresh();
    await settle();
    world.logins = [login(3000)];
    const synced = engine.accountsChanged();
    before.resolve([login(1000, { needsLogin: true })]);
    await Promise.all([refreshed, synced]);
    expect(world.notify).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toMatchObject({ accounts: [account({ loggedInAt: 3000 })], alerts: [] });
    expect(world.state().alerted).toEqual([]);
  });

  it('notifies once per incident, across restarts, and again when it comes back', async () => {
    const world = makeWorld();
    world.server.stories = [story(7, { status: 'error', lastError: 'TTC từ chối' })];
    const first = world.start();
    await first.refresh();
    await first.refresh();
    expect(world.notify).toHaveBeenCalledTimes(1);
    expect(world.notify.mock.calls[0][1]).toContain('TTC từ chối');
    expect(world.state().alerted).toEqual(['story:107']);
    first.stop();

    const engine = world.start();
    await engine.refresh();
    expect(engine.getSnapshot().alerts).toMatchObject([{ key: 'story:107', bookId: 7 }]);
    expect(world.notify).toHaveBeenCalledTimes(1);

    // No answer is no news: the incident stays.
    world.overview.mockRejectedValueOnce(network());
    await engine.refresh();
    expect(engine.getSnapshot().alerts).toHaveLength(1);
    expect(world.state().alerted).toEqual(['story:107']);

    world.server.stories = [story(7)];
    await engine.refresh();
    expect(engine.getSnapshot().alerts).toEqual([]);
    expect(world.state().alerted).toEqual([]);

    world.server.stories = [story(7, { status: 'error', lastError: 'lại lỗi' })];
    await engine.refresh();
    expect(world.notify).toHaveBeenCalledTimes(2);
  });

  it('does not repeat the error of a story its account was hiding', async () => {
    const world = makeWorld();
    world.server.stories = [story(7, { status: 'error' })];
    world.server.accounts = [account()];
    const engine = world.start();
    await engine.refresh();
    world.server.accounts = [account({ status: 'needs_login' })];
    await engine.refresh();
    expect(engine.getSnapshot().alerts.map((a) => a.key)).toEqual(['account:u']);
    world.server.accounts = [account()];
    await engine.refresh();
    expect(engine.getSnapshot().alerts.map((a) => a.key)).toEqual(['story:107']);
    expect(world.notify).toHaveBeenCalledTimes(2);
  });
});

describe('BoardEngine.forget', () => {
  it('drops a story only when the server cannot be asked about it', async () => {
    const world = makeWorld({ stories: [story(7), story(8)], pushed: { 7: 'a', 8: 'b' } });
    world.server.stories = [story(7, { status: 'error' }), story(8)];
    const engine = world.start();
    await engine.refresh();
    engine.forget(7);
    expect(engine.lockReason(7)).toBe(LOCKED);

    world.overview.mockRejectedValueOnce(network());
    await engine.refresh();
    engine.forget(7);
    expect(engine.lockReason(7)).toBe(LOCKED);

    world.overview.mockRejectedValueOnce(unauthorized());
    await engine.refresh();
    expect(engine.getSnapshot().alerts).toHaveLength(1);
    engine.forget(7);
    expect(engine.lockReason(7)).toBeNull();
    expect(engine.getSnapshot().alerts).toEqual([]);
    expect(world.state()).toMatchObject({ stories: [story(8)], pushed: { 8: 'b' } });

    world.key = '';
    engine.keyChanged();
    engine.forget(8);
    expect(engine.lockReason(8)).toBeNull();
    expect(world.state().stories).toEqual([]);
  });
});
