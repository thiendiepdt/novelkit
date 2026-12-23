import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type PerBookSettings } from '@/features/settings/types';
import type { ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import type { TtcAccountInfo, TtcChapter } from '../types';
import { parseLocalChapters, parseOptionsFromSettings } from '../utils/localChapters';
import { readManifest } from '../utils/originals';
import type { BoardClient } from './client';
import { bookSections, diffSettings, sharedFromApp, type BoardState } from './boardState';
import { BoardEngine, REFRESH_MS, type BoardDeps } from './boardEngine';
import { BoardApiError, type AccountView, type StoryPart, type StorySettings, type StoryView } from './types';

const LOCKED = 'Truyện đang nổi bảng qua server: bấm "Gỡ khỏi server" để đăng cách khác';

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
  partsSkipped: 0,
  lastError: null,
  failCount: 0,
  crowded: false,
  ...patch,
  settings: { ...SERVER, ...settings },
});

const account = (patch: Partial<AccountView> = {}): AccountView => ({
  username: 'u',
  displayName: 'U',
  status: 'ok',
  loggedInAt: 1000,
  expiresAt: 0,
  storyGapMinutes: 5,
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
const exists = () => new BoardApiError(409, 'story_exists', 'Truyện này đã được đưa lên');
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

/** The fields a story shares with the app, as `writeBookSettings` gets them on first sight. */
const shared = (settings: Partial<StorySettings> = {}) => {
  const all: Partial<StorySettings> = { ...SERVER, ...settings };
  delete all.initialBatch;
  delete all.perTurn;
  delete all.turnGapMinutes;
  delete all.postWindows;
  return all;
};

/** A folder of chapters of 100 words in 10 paragraphs; `titles` renames some. */
const folder = (count: number, titles: Record<number, string> = {}): ChapterFile[] =>
  Array.from({ length: count }, (_, i) => ({
    name: `${i + 1}.txt`,
    text: [titles[i + 1] ?? `Chương ${i + 1}: Tên ${i + 1}`, ...Array(10).fill(Array(10).fill(`chữ${i + 1}`).join(' '))].join('\n\n'),
  }));

/** The chapter list of TTC after a folder was posted with these settings. */
const posted = (files: ChapterFile[], settings: AppSettings = DEFAULT_SETTINGS): TtcChapter[] =>
  parseLocalChapters(files, parseOptionsFromSettings(settings)).map((c) => ({
    chapterNumber: c.index,
    title: c.title,
    wordCount: c.word_count,
    views: 0,
    status: null,
    chapter_price: 0,
    last_chap_updated: null,
  }));

const withSplit = (splitter: Partial<AppSettings['splitter']>): AppSettings => ({
  ...DEFAULT_SETTINGS,
  splitter: { ...DEFAULT_SETTINGS.splitter, ...splitter },
});

/** Let every promise that can settle do so. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

type Parser = ReturnType<BoardDeps['parser']>;

/** A fake server, the TTC logins of this machine, its settings and folders. */
function makeWorld(saved: Partial<BoardState> | null = null) {
  const server = { stories: [] as StoryView[], accounts: [] as AccountView[] };
  /** Change a story on the server, and answer it as it is now. */
  const onServer = (id: number, change: (story: StoryView) => StoryView): StoryView => {
    server.stories = server.stories.map((s) => (s.id === id ? change(s) : s));
    const found = server.stories.find((s) => s.id === id);
    if (!found) throw new BoardApiError(404, 'not_found', 'Không tìm thấy truyện');
    return structuredClone(found);
  };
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
    /** The turns of its stories move with it. */
    setStoryGap: vi.fn<BoardClient['setStoryGap']>(async (_key, username, storyGapMinutes) => {
      server.accounts = server.accounts.map((a) => (a.username === username ? { ...a, storyGapMinutes } : a));
      server.stories = server.stories.map((s) => ({ ...s, nextTurnAt: storyGapMinutes * 60_000 }));
      return structuredClone(server.accounts.find((a) => a.username === username)!);
    }),
    storyParts: vi.fn<BoardClient['storyParts']>(async () => [{ index: 1, title: 'Chương 1', wordCount: 100 }]),
    storySkipped: vi.fn<BoardClient['storySkipped']>(async () => [{ originalNo: 2, title: 'Lời tác giả', wordCount: 120, after: 1 }]),
    history: vi.fn<BoardClient['history']>(async () => []),
    createStory: vi.fn<BoardClient['createStory']>(async (_key, input) => {
      const made = story(input.ttcBookId, { title: input.title, account: input.account }, input.settings);
      server.stories = [...server.stories, made];
      return made;
    }),
    updateSettings: vi.fn<BoardClient['updateSettings']>(async (_key, id, settings) =>
      onServer(id, (s) => ({ ...s, settings: { ...s.settings, ...settings } })),
    ),
    storyAction: vi.fn<BoardClient['storyAction']>(async (_key, id, action) =>
      onServer(id, (s) => ({ ...s, status: action === 'pause' ? 'paused' : 'running' })),
    ),
    storyResync: vi.fn<BoardClient['storyResync']>(async (_key, id, from) =>
      onServer(id, (s) => ({ ...s, resyncFrom: from })),
    ),
    removeStory: vi.fn<BoardClient['removeStory']>(async (_key, id) => {
      server.stories = server.stories.filter((s) => s.id !== id);
      return { deleted: true };
    }),
    push: vi.fn<BoardClient['push']>(async (_key, id, _sourceMode, originals) => ({
      story: onServer(id, (s) => ({ ...s, originalsTotal: originals.length })),
      sent: 2,
      total: originals.length,
    })),
    /** The folder picked for each book, what is in it, and the chapters TTC has. */
    folders: { 7: 'D:/truyen/7', 8: 'D:/truyen/8' } as Record<number, string>,
    files: folder(6),
    ttc: [] as TtcChapter[],
    readFolder: vi.fn<BoardDeps['readFolder']>(async (): Promise<ChapterFile[]> => world.files),
    fetchRemote: vi.fn<BoardDeps['fetchRemote']>(async (): Promise<TtcChapter[]> => world.ttc),
    /** The real reading of the folder, without the worker. */
    parser: {
      manifest: vi.fn<Parser['manifest']>(async (files, opts) => readManifest(files, opts)),
      manifestInfo: vi.fn<Parser['manifestInfo']>(async (files, opts) => {
        const { digest, originals } = readManifest(files, opts);
        return { digest, count: originals.length };
      }),
      allChapters: vi.fn<Parser['allChapters']>(async (files, opts) => parseLocalChapters(files, opts)),
    },
    /** Every request sent to the server to change something. */
    sent: () =>
      [world.syncAccount, world.createStory, world.updateSettings, world.storyAction, world.removeStory, world.push].flatMap(
        (call) => call.mock.calls as unknown[][],
      ),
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
    edit: (bookId: number, splitter: PerBookSettings['splitter'], ttcUploader: PerBookSettings['ttcUploader'] = {}) => {
      books[bookId] = {
        splitter: { ...books[bookId]?.splitter, ...splitter },
        ttcUploader: { ...books[bookId]?.ttcUploader, ...ttcUploader },
      };
    },
    /** "Xóa mọi Override của Truyện này" in the settings. */
    clearBook: (bookId: number) => {
      delete books[bookId];
    },
    state: () => JSON.parse(world.saved!) as BoardState,
    start: () => {
      const engine = new BoardEngine(deps);
      engine.start();
      return engine;
    },
  };
  const deps: BoardDeps = {
    now: () => world.now,
    load: () => world.saved,
    save: (json) => world.save(json),
    apiKey: () => world.key,
    client: {
      me: () => Promise.reject(new Error('not expected')),
      overview: (key) => world.overview(key),
      syncAccount: (key, username) => world.syncAccount(key, username),
      setStoryGap: (key, username, minutes) => world.setStoryGap(key, username, minutes),
      storyParts: (key, id) => world.storyParts(key, id),
      storySkipped: (key, id) => world.storySkipped(key, id),
      history: (key) => world.history(key),
      createStory: (key, input) => world.createStory(key, input),
      updateSettings: (key, id, settings) => world.updateSettings(key, id, settings),
      storyAction: (key, id, action) => world.storyAction(key, id, action),
      storyResync: (key, id, from) => world.storyResync(key, id, from),
      removeStory: (key, id) => world.removeStory(key, id),
      push: (key, id, sourceMode, originals) => world.push(key, id, sourceMode, originals),
    },
    folderOf: (bookId) => world.folders[bookId] ?? '',
    readFolder: (path) => world.readFolder(path),
    parser: () => world.parser,
    fetchRemote: (bookId, username) => world.fetchRemote(bookId, username),
    localAccounts: () => world.localAccounts(),
    settingsFor: (bookId) => world.settingsFor(bookId),
    hasOwnSkipShort: (bookId) => typeof books[bookId]?.ttcUploader?.skipShortChapters === 'boolean',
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

    expect(world.state()).toEqual({
      stories: world.server.stories,
      accounts: world.server.accounts,
      pushed: {},
      alerted: [],
      maybeOnServer: [],
      skipShortGiven: true,
    });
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

describe('BoardEngine: skipShortChapters on the day of the update', () => {
  const ON = { skipShortChapters: true };
  const OFF = { skipShortChapters: false };
  /** App 1.11 saved the story as the server gave it, and wrote every setting it knew to the book. */
  const from111 = (settings: Partial<StorySettings>) => {
    const saved = story(7, {}, settings);
    const world = makeWorld({ stories: [saved] });
    const own: Partial<StorySettings> = shared();
    delete own.skipShortChapters;
    const { splitter, ttcUploader } = bookSections(own);
    world.edit(7, splitter, ttcUploader);
    world.server.stories = [structuredClone(saved)];
    return world;
  };
  /** What the toolbar shows as unsaved. */
  const unsaved = (world: ReturnType<typeof makeWorld>, engine: BoardEngine) =>
    diffSettings(engine.storyOf(7)!.settings, sharedFromApp(world.settingsFor(7)));

  it('gives the book the saved value of the server before anything is asked, and nothing looks edited', async () => {
    const world = from111(ON);
    const engine = world.start();
    expect(world.overview).not.toHaveBeenCalled();
    expect(world.writeBookSettings.mock.calls).toEqual([[7, ON]]);
    expect(unsaved(world, engine)).toEqual({});

    await engine.refresh();
    expect(world.writeBookSettings).toHaveBeenCalledTimes(1);
    expect(unsaved(world, engine)).toEqual({});
  });

  it('then follows the server, which turned it off since', async () => {
    const world = from111(ON);
    world.server.stories = [story(7, {}, OFF)];
    const engine = world.start();
    await engine.refresh();
    expect(world.writeBookSettings.mock.calls).toEqual([
      [7, ON],
      [7, OFF],
    ]);
    expect(unsaved(world, engine)).toEqual({});
  });

  it('leaves it on for a story that is gone from the server: its chapters on TTC are numbered that way', async () => {
    const world = from111(ON);
    world.server.stories = [];
    const engine = world.start();
    await engine.refresh();
    expect(engine.storyOf(7)).toBeUndefined();
    expect(world.settingsFor(7).ttcUploader.skipShortChapters).toBe(true);
  });

  it('never writes over a value of the book: an unsaved edit stays one, also when 1.11 ran in between', async () => {
    const world = from111(ON);
    world.edit(7, {}, OFF);
    const engine = world.start();
    expect(world.writeBookSettings).not.toHaveBeenCalled();
    await engine.refresh();
    expect(world.writeBookSettings).not.toHaveBeenCalled();
    expect(unsaved(world, engine)).toEqual(OFF);
  });

  it('gives off to the book of a story saved without the setting', async () => {
    // `undefined` is left out of the JSON.
    const world = from111({ skipShortChapters: undefined });
    const engine = world.start();
    expect(world.writeBookSettings.mock.calls).toEqual([[7, OFF]]);
    expect(unsaved(world, engine)).toEqual({});
    // An older server does not know it either.
    await engine.refresh();
    expect(world.writeBookSettings).toHaveBeenCalledTimes(1);
    expect(unsaved(world, engine)).toEqual({});
  });

  it.each([
    ['', true],
    [', also when the server did not answer all the time', false],
  ])('does not come back over overrides that were cleared here since%s', async (_name, answers) => {
    const world = from111(ON);
    if (!answers) world.overview.mockRejectedValue(network());
    const first = world.start();
    await first.refresh();
    world.clearBook(7);
    expect(unsaved(world, first)).toEqual(OFF);
    first.stop();
    world.writeBookSettings.mockClear();

    const engine = world.start();
    await engine.refresh();
    expect(world.writeBookSettings).not.toHaveBeenCalled();
    expect(unsaved(world, engine)).toEqual(OFF);
  });

  it('writes once, also when it starts again before the settings show it', () => {
    const world = from111(ON);
    world.writeBookSettings.mockImplementation(() => {});
    const engine = world.start();
    engine.stop();
    engine.start();
    expect(world.writeBookSettings).toHaveBeenCalledTimes(1);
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

  it('starts over too when the same key was cleared and typed again during the cookie sync', async () => {
    const world = makeWorld();
    world.server.accounts = [account({ status: 'needs_login' })];
    world.logins = [login(2000)];
    const late = deferred<AccountView>();
    world.syncAccount.mockReturnValueOnce(late.promise);
    const engine = world.start();
    const done = engine.refresh();
    await settle();
    expect(world.syncAccount).toHaveBeenCalledTimes(1);

    world.key = '';
    engine.keyChanged();
    world.key = 'me:secret-key';
    engine.keyChanged();
    // The server took the cookie, but that answer was asked for before the key went away.
    world.server.accounts = [account({ loggedInAt: 2000 })];
    late.resolve(account({ loggedInAt: 2000 }));
    await done;
    expect(world.notify).not.toHaveBeenCalled();
    expect(world.overview).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot()).toMatchObject({ accounts: [account({ loggedInAt: 2000 })], alerts: [], refreshedAt: world.now });
  });

  it('writes and schedules nothing once stopped', async () => {
    const world = makeWorld({ stories: [story(7)], skipShortGiven: true });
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

  it('shows none without a key, and does not notify the same incident again when the key is back', async () => {
    const world = makeWorld();
    const incident = story(7, { status: 'error', lastError: 'TTC từ chối' });
    world.server.stories = [incident];
    const engine = world.start();
    await engine.refresh();
    expect(engine.getSnapshot().alerts).toHaveLength(1);

    const key = world.key;
    world.key = '';
    engine.keyChanged();
    expect(engine.getSnapshot()).toMatchObject({ configured: false, alerts: [], stories: [incident] });
    expect(world.state().alerted).toEqual(['story:107']);

    world.key = key;
    engine.keyChanged();
    await settle();
    expect(engine.getSnapshot().alerts).toMatchObject([{ key: 'story:107', bookId: 7 }]);
    expect(world.notify).toHaveBeenCalledTimes(1);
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

// ─── Commands ──────────────────────────────────────────────

const CHANGED = 'Folder, cài đặt hay số chương trên server vừa thay đổi, hãy kiểm tra lại';
const MAYBE = 'Truyện có thể đã ở trên server nổi bảng: đợi server trả lời rồi mới đăng cách khác được';

/** An app that knows story 7 (and 8) on the server, with the account `u` logged in there. */
async function withStory(patch: Partial<StoryView> = {}, settings: Partial<StorySettings> = {}) {
  const world = makeWorld();
  world.server.stories = [story(7, patch, settings), story(8)];
  world.server.accounts = [account()];
  const engine = world.start();
  await engine.refresh();
  return { world, engine };
}

/** An app with no story on the server. */
async function withoutStory(accounts = [account()]) {
  const world = makeWorld();
  world.server.accounts = accounts;
  const engine = world.start();
  await engine.refresh();
  return { world, engine };
}

/** Check the folder, as the UI does first, and take the digest the user agrees to. */
async function confirmed(engine: BoardEngine, bookId = 7) {
  const result = await engine.check(bookId, 'u');
  if (result.kind !== 'ready') throw new Error(`not ready: ${JSON.stringify(result)}`);
  return result.digest;
}

/** The digest of the folder alone, as it is remembered after a push. */
const folderDigest = (world: ReturnType<typeof makeWorld>) => readManifest(world.files, DEFAULT_SETTINGS.ttcUploader).digest;

const plan = (digest: string, bookId = 7) => ({ bookId, title: `Tên ${bookId}`, account: 'u', initialBatch: 50, perTurn: 2, turnGapMinutes: 180, postWindows: '19:00-22:00', digest });

/** The texts of `activity` from now on, each once in a row. */
function followActivity(engine: BoardEngine) {
  const seen: (string | null)[] = [];
  engine.subscribe(() => {
    const text = engine.getSnapshot().activity?.text ?? null;
    if (seen.at(-1) !== text) seen.push(text);
  });
  return seen;
}

describe('BoardEngine.check', () => {
  it.each<[string, (world: ReturnType<typeof makeWorld>) => void, string]>([
    ['no folder', (w) => (w.folders = {}), 'Chưa chọn folder cho truyện này'],
    ['a folder that is gone', (w) => w.readFolder.mockRejectedValue('không có folder'), 'Không đọc được folder: không có folder'],
    ['no .txt', (w) => (w.files = []), 'Folder không có file .txt'],
    ['no chapter', (w) => (w.files = [{ name: '1.txt', text: ' \n ' }]), 'Không tách được chương nào từ folder'],
    ['a parser that fails', (w) => w.parser.manifestInfo.mockRejectedValue(new Error('hỏng')), 'Lỗi tách chương: hỏng'],
    ['a parser that fails later', (w) => w.parser.allChapters.mockRejectedValue(new Error('hỏng')), 'Lỗi tách chương: hỏng'],
    ['no answer of TTC', (w) => w.fetchRemote.mockRejectedValue('hết giờ'), 'Không tải được danh sách chương trên TTC: hết giờ'],
  ])('says what is wrong: %s', async (_name, given, reason) => {
    const { world, engine } = await withStory();
    given(world);
    expect(await engine.check(7, 'u')).toEqual({ kind: 'invalid', reason });
  });

  it('asks nothing of TTC when the folder is the one this machine pushed last', async () => {
    const { world, engine } = await withStory();
    await engine.push(7, await confirmed(engine));
    world.fetchRemote.mockClear();
    expect(await engine.check(7, 'u')).toEqual({ kind: 'same', originals: 6 });
    expect(world.fetchRemote).not.toHaveBeenCalled();

    // Another machine pushed more chapters since: this folder would take them away.
    world.server.stories = [story(7, { originalsTotal: 10 })];
    await engine.refresh();
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready', shrink: { from: 10, to: 6 } });
  });

  it('lets the same folder be pushed again to a story in error: its text may be lost on the server', async () => {
    const { world, engine } = await withStory();
    await engine.push(7, await confirmed(engine));
    world.ttc = posted(folder(6));
    world.server.stories = [story(7, { originalsTotal: 6, status: 'error', lastError: 'Thiếu nội dung' })];
    await engine.refresh();
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready', originals: 6, newCount: 0, overwrite: null, shrink: null });
    world.push.mockClear();
    await engine.push(7, await confirmed(engine));
    expect(world.push).toHaveBeenCalledTimes(1);

    // For no other status: nothing is wrong there.
    for (const status of ['running', 'paused', 'caught_up'] as const) {
      world.server.stories = [story(7, { originalsTotal: 6, status })];
      await engine.refresh();
      expect(await engine.check(7, 'u')).toEqual({ kind: 'same', originals: 6 });
    }
  });

  it('does not take an unpushed folder for a pushed one because the count is right', async () => {
    const { engine } = await withStory({ originalsTotal: 6 });
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready', originals: 6 });
  });

  it('cuts with the settings of the server, whatever is being edited here', async () => {
    const { world, engine } = await withStory({}, { maxWords: 60, minWords: 0, splitFromChapter: 2, skipChapters: 1 });
    const server = world.settingsFor(7);
    world.ttc = [...posted(folder(1)), ...posted(folder(6), server)].map((c, i) => ({ ...c, chapterNumber: i + 1 }));
    world.edit(7, { maxWords: 500, minWords: 90, roundUp: true }, { enableSplit: false, splitFromChapter: 1, skipChapters: 0 });
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready', originals: 6, newCount: 0, overwrite: null, shrink: null });
    expect(world.fetchRemote.mock.calls).toEqual([[7, 'u']]);
  });

  it('cuts with the settings of this machine when the story is not on the server', async () => {
    const { world, engine } = await withoutStory();
    world.edit(7, { maxWords: 60, minWords: 0 });
    world.ttc = posted(folder(6), withSplit({ maxWords: 60, minWords: 0 }));
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready', newCount: 0, overwrite: null, shrink: null });
    world.ttc = posted(folder(6));
    expect(await engine.check(7, 'u')).toMatchObject({
      overwrite: { from: 1, to: 6, local: 'Chương 1: Tên 1 (1/2)', remote: 'Chương 1: Tên 1' },
    });
  });

  it('reads the folder the way this machine does: the server does not know how', async () => {
    const { world, engine } = await withStory();
    world.files = folder(3, { 1: 'Mở đầu', 2: 'Gặp gỡ', 3: 'Chia tay' });
    world.edit(7, {}, { localSortMode: 'file', fileFirstLineTitle: true });
    world.ttc = posted(world.files, world.settingsFor(7));
    expect(world.ttc.map((c) => c.title)).toEqual(['Mở đầu', 'Gặp gỡ', 'Chia tay']);
    expect(await engine.check(7, 'u')).toMatchObject({ originals: 3, newCount: 0, overwrite: null });
  });

  it('names the chapters on TTC that would be overwritten', async () => {
    const { world, engine } = await withStory();
    world.ttc = posted(folder(5));
    world.files = folder(7, { 2: 'Chương 2: Tên mới' });
    expect(await engine.check(7, 'u')).toEqual({
      kind: 'ready',
      digest: expect.any(String),
      originals: 7,
      newCount: 2,
      overwrite: { from: 2, to: 5, local: 'Chương 2: Tên mới', remote: 'Chương 2: Tên 2' },
      shrink: null,
    });

    // By its number on TTC, also when one is missing in between.
    world.ttc = world.ttc.filter((c) => c.chapterNumber !== 4);
    expect(await engine.check(7, 'u')).toMatchObject({ overwrite: { from: 2, to: 5 } });
  });

  it('counts only the chapters the server has something for: those after the folder stay', async () => {
    const { world, engine } = await withStory();
    world.ttc = posted(folder(9));
    world.files = folder(4, { 2: 'Chương 2: Tên mới' });
    expect(await engine.check(7, 'u')).toMatchObject({ newCount: 0, overwrite: { from: 2, to: 4 } });

    // TTC numbers from 0: chapter 5 of the folder differs, but the server stops at the last number, 4.
    world.ttc = posted(folder(5)).map((c) => ({ ...c, chapterNumber: c.chapterNumber - 1 }));
    world.files = folder(5, { 5: 'Chương 5: Tên mới' });
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready', overwrite: null });
  });

  it('tells when the server would lose chapters', async () => {
    const { engine } = await withStory({ originalsTotal: 10 });
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready', originals: 6, overwrite: null, shrink: { from: 10, to: 6 } });
  });

  it('has nothing to ask about when there are only new chapters', async () => {
    const { world, engine } = await withStory({ originalsTotal: 5 });
    world.ttc = posted(folder(5));
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready', originals: 6, newCount: 1, overwrite: null, shrink: null });
    expect(world.sent()).toEqual([]);
  });

  it('waits for the list of the server instead of using the one of an earlier run', async () => {
    const world = makeWorld({ stories: [story(7, { originalsTotal: 6 })], accounts: [account()] });
    world.server.stories = [story(7, { originalsTotal: 10 })];
    const engine = world.start();
    expect(await engine.check(7, 'u')).toMatchObject({ shrink: { from: 10, to: 6 } });
    expect(world.overview).toHaveBeenCalledTimes(1);

    // Same for a list that is on its way, without asking for another.
    const late = deferred<{ stories: StoryView[]; accounts: AccountView[] }>();
    world.overview.mockReturnValueOnce(late.promise);
    void engine.refresh();
    const checked = engine.check(7, 'u');
    await settle();
    late.resolve({ stories: [story(7, { originalsTotal: 12 })], accounts: [] });
    expect(await checked).toMatchObject({ shrink: { from: 12, to: 6 } });
    expect(world.overview).toHaveBeenCalledTimes(2);

    // The server does not answer: the last list is what there is.
    world.overview.mockRejectedValueOnce(network());
    expect(await world.start().check(7, 'u')).toMatchObject({ shrink: { from: 12, to: 6 } });
  });
});

describe('BoardEngine.launch', () => {
  it('creates the story with the settings of this machine, then pushes the folder', async () => {
    const { world, engine } = await withoutStory();
    world.edit(7, { maxWords: 1500 }, { chapterPrice: 90, unlockTimer: '3d' });
    const digest = await confirmed(engine);
    await engine.launch(plan(digest));

    const settings = { ...SERVER, maxWords: 1500, chapterPrice: 90, unlockTimer: '3d', initialBatch: 50, perTurn: 2, turnGapMinutes: 180, postWindows: '19:00-22:00' };
    expect(world.createStory.mock.calls).toEqual([['me:secret-key', { account: 'u', ttcBookId: 7, title: 'Tên 7', settings }]]);
    expect(world.push.mock.calls).toEqual([['me:secret-key', 107, 'headings', readManifest(world.files, DEFAULT_SETTINGS.ttcUploader).originals]]);
    expect(engine.storyOf(7)).toMatchObject({ title: 'Tên 7', settings, originalsTotal: 6 });
    expect(engine.lockReason(7)).toBe(LOCKED);
    expect(world.state()).toMatchObject({ stories: [{ ttcBookId: 7, originalsTotal: 6 }], pushed: { 7: folderDigest(world) } });
    expect(engine.getSnapshot().activity).toBeNull();
    expect(await engine.check(7, 'u')).toEqual({ kind: 'same', originals: 6 });
  });

  it.each<[string, AccountView[], boolean]>([
    ['has no such account', [], true],
    ['has only another account', [account({ username: 'v' })], true],
    ['needs a new login', [account({ status: 'needs_login' })], true],
    ['has a working one', [account()], false],
  ])('gives the server the cookie first when it %s', async (_name, accounts, given) => {
    const { world, engine } = await withoutStory(accounts);
    const digest = await confirmed(engine);
    world.logins = [login(2000)];
    await engine.launch(plan(digest));
    expect(world.syncAccount.mock.calls).toEqual(given ? [['me:secret-key', 'u']] : []);
    expect(engine.getSnapshot().accounts.filter((a) => a.username === 'u')).toEqual([account({ loggedInAt: given ? 2000 : 1000 })]);
    expect(engine.getSnapshot().accounts).toHaveLength(accounts.some((a) => a.username === 'v') ? 2 : 1);
    if (given) expect(world.syncAccount.mock.invocationCallOrder[0]).toBeLessThan(world.createStory.mock.invocationCallOrder[0]);
  });

  it('does not push a cookie that is already on its way', async () => {
    const { world, engine } = await withoutStory([account({ status: 'needs_login' })]);
    const digest = await confirmed(engine);
    world.logins = [login(2000)];
    const cookie = deferred<AccountView>();
    world.syncAccount.mockReturnValueOnce(cookie.promise);
    const synced = engine.accountsChanged();
    const launched = engine.launch(plan(digest));
    await settle();
    expect(world.createStory).not.toHaveBeenCalled();
    cookie.resolve(account({ loggedInAt: 2000 }));
    await Promise.all([synced, launched]);
    expect(world.syncAccount).toHaveBeenCalledTimes(1);
    expect(world.createStory).toHaveBeenCalledTimes(1);
  });

  it('does not count on an account known from an earlier run only', async () => {
    const world = makeWorld({ accounts: [account()] });
    world.overview.mockRejectedValue(network());
    const engine = world.start();
    await engine.launch(plan(await confirmed(engine)));
    expect(world.syncAccount.mock.calls).toEqual([['me:secret-key', 'u']]);
    expect(engine.getSnapshot().accounts).toHaveLength(1);
  });

  it('stops at a refused cookie, with the words of the server', async () => {
    const { world, engine } = await withoutStory([]);
    const digest = await confirmed(engine);
    world.syncAccount.mockRejectedValueOnce(rejected());
    let locked: string | null = null;
    engine.subscribe(() => (locked = engine.lockReason(7)));
    const launched = engine.launch(plan(digest));
    expect(locked).not.toBeNull();
    await expect(launched).rejects.toThrow('TTC không nhận cookie này');
    expect(world.createStory).not.toHaveBeenCalled();
    // The UI hears of it: it reads the lock when the snapshot changes.
    expect(locked).toBeNull();
    expect(engine.getSnapshot()).toMatchObject({ activity: null, accounts: [] });
  });

  it.each([
    [400, 'not_owner'],
    [401, 'unauthorized'],
    [404, 'not_found'],
    [409, 'needs_login'],
  ])('unlocks at once when the server refuses the story: %i %s', async (status, code) => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    world.overview.mockClear();
    world.createStory.mockRejectedValueOnce(new BoardApiError(status, code, 'Không được'));
    await expect(engine.launch(plan(digest))).rejects.toThrow('Không được');
    expect(world.overview).not.toHaveBeenCalled();
    expect(world.push).not.toHaveBeenCalled();
    expect(engine.lockReason(7)).toBeNull();
  });

  it('sends the settings there were at the press, also when it has to wait', async () => {
    const { world, engine } = await withoutStory();
    const digests = [await confirmed(engine, 8), await confirmed(engine)];
    const creating = deferred<StoryView>();
    world.createStory.mockReturnValueOnce(creating.promise);
    const first = engine.launch(plan(digests[0], 8));
    const second = engine.launch(plan(digests[1]));
    await settle();
    world.edit(7, { maxWords: 15 });
    world.server.stories = [story(8)];
    creating.resolve(story(8));
    await Promise.all([first, second]);
    expect(world.createStory.mock.calls[1][1]).toMatchObject({ ttcBookId: 7, settings: { maxWords: 1700 } });
  });

  it('lists the story once when a refresh found it before the answer came', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    const creating = deferred<StoryView>();
    world.createStory.mockReturnValueOnce(creating.promise);
    const launched = engine.launch(plan(digest));
    await settle();
    world.server.stories = [story(7)];
    await engine.refresh();
    creating.resolve(story(7));
    await launched;
    expect(engine.getSnapshot().stories.map((s) => s.ttcBookId)).toEqual([7]);
  });

  it('locks the story from the press to the end, also while it waits', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    const other = await confirmed(engine, 8);
    const creating = deferred<StoryView>();
    world.createStory.mockReturnValueOnce(creating.promise);
    /** Whether story 7 was locked, at every change of the snapshot: the UI reads it only then. */
    const locked: boolean[] = [];
    engine.subscribe(() => locked.push(engine.lockReason(7) !== null));

    const first = engine.launch(plan(digest));
    const second = engine.launch(plan(other, 8));
    expect(locked).toContain(true);
    expect(engine.lockReason(8)).not.toBeNull();
    expect(engine.lockReason(9)).toBeNull();
    await settle();
    expect(locked).not.toContain(false);

    creating.reject(new BoardApiError(400, 'not_owner', 'Truyện không thuộc tài khoản này'));
    await expect(first).rejects.toThrow('không thuộc tài khoản này');
    expect(engine.lockReason(7)).toBeNull();
    expect(locked.at(-1)).toBe(false);
    await second;
    expect(engine.lockReason(8)).toBe(LOCKED);
  });

  it('keeps the story when its folder could not be pushed, and can push it again', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    world.push.mockRejectedValueOnce(network());
    await expect(engine.launch(plan(digest))).rejects.toThrow(network().message);
    expect(engine.lockReason(7)).toBe(LOCKED);
    expect(world.state()).toMatchObject({ stories: [{ ttcBookId: 7 }], pushed: {} });

    expect(await engine.push(7, await confirmed(engine))).toEqual({ sent: 2, total: 6 });
    expect(world.state().pushed).toEqual({ 7: folderDigest(world) });
  });

  it('goes on with a story the server already has', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    // The answer of an earlier launch was lost.
    world.createStory.mockImplementationOnce(async (_key, input) => {
      world.server.stories = [story(7, {}, input.settings)];
      throw exists();
    });
    await engine.launch(plan(digest));
    expect(world.push).toHaveBeenCalledTimes(1);
    expect(engine.storyOf(7)).toMatchObject({ id: 107, originalsTotal: 6 });
    expect(world.state()).toMatchObject({ pushed: { 7: folderDigest(world) }, maybeOnServer: [] });
  });

  it.each<[string, Partial<StoryView>, Partial<StorySettings>]>([
    ['it has more chapters there', { originalsTotal: 10 }, {}],
    ['it is cut in another way there', {}, { maxWords: 2000 }],
  ])('does not push over a story of another machine unasked when %s', async (_name, patch, settings) => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    world.server.stories = [story(7, patch, settings)];
    world.createStory.mockRejectedValueOnce(exists());
    await expect(engine.launch(plan(digest))).rejects.toThrow('hãy kiểm tra lại');
    expect(world.push).not.toHaveBeenCalled();
    expect(engine.lockReason(7)).toBe(LOCKED);
  });

  it('gives the answer of the server when the story it has cannot be read', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    world.createStory.mockRejectedValueOnce(exists());
    world.overview.mockRejectedValueOnce(network());
    await expect(engine.launch(plan(digest))).rejects.toThrow('Truyện này đã được đưa lên');
    expect(world.push).not.toHaveBeenCalled();
    // The server just said that it has the story.
    expect(engine.lockReason(7)).toBe(MAYBE);

    // What was known of it before does not do: it may have changed there.
    world.server.stories = [story(7)];
    await engine.refresh();
    expect(engine.lockReason(7)).toBe(LOCKED);
    const again = await confirmed(engine);
    world.createStory.mockRejectedValueOnce(exists());
    world.overview.mockRejectedValueOnce(network());
    await expect(engine.launch(plan(again))).rejects.toThrow('Truyện này đã được đưa lên');
    expect(world.push).not.toHaveBeenCalled();
  });

  it('sends nothing when the folder is not the one that was checked', async () => {
    const { world, engine } = await withoutStory([]);
    const digest = await confirmed(engine);
    world.files = folder(6, { 3: 'Chương 3: Khác' });
    await expect(engine.launch(plan(digest))).rejects.toThrow(CHANGED);
    expect(world.sent()).toEqual([]);
    expect(engine.lockReason(7)).toBeNull();
  });

  it('sends nothing when the cut is not the one that was compared', async () => {
    const { world, engine } = await withoutStory([]);
    const comparing = deferred<TtcChapter[]>();
    world.fetchRemote.mockReturnValueOnce(comparing.promise);
    const checking = confirmed(engine);
    await settle();
    world.edit(7, { maxWords: 1500 });
    comparing.resolve([]);
    const digest = await checking;
    await expect(engine.launch(plan(digest))).rejects.toThrow(CHANGED);
    expect(world.sent()).toEqual([]);
    expect(engine.lockReason(7)).toBeNull();

    // A price changes no chapter that is on TTC.
    const again = await confirmed(engine);
    world.edit(7, {}, { chapterPrice: 90 });
    await engine.launch(plan(again));
    expect(world.createStory.mock.calls[0][1].settings).toMatchObject({ maxWords: 1500, chapterPrice: 90 });
  });

  it('sends nothing when the story turned up on the server after the check', async () => {
    const { world, engine } = await withoutStory([]);
    const digest = await confirmed(engine);
    world.server.stories = [story(7)];
    await engine.refresh();
    await expect(engine.launch(plan(digest))).rejects.toThrow(CHANGED);
    expect(world.sent()).toEqual([]);
    expect(engine.lockReason(7)).toBe(LOCKED);
  });

  it('says what it is doing', async () => {
    const { world, engine } = await withoutStory([]);
    const digest = await confirmed(engine);
    world.push.mockImplementationOnce(async (_key, id, _mode, originals) => {
      engine.pushProgress({ storyId: id, sent: 200, total: 450 });
      engine.pushProgress({ storyId: 999, sent: 1, total: 2 });
      return { story: world.server.stories[0], sent: 450, total: originals.length };
    });
    const seen = followActivity(engine);
    await engine.launch(plan(digest));
    expect(seen.slice(1)).toEqual([
      'Đang đọc folder',
      'Đang gửi cookie TTC',
      'Đang đưa truyện lên server',
      'Đang đẩy chương',
      'Đang đẩy chương 200/450',
      null,
    ]);
    // An event that comes after the end.
    engine.pushProgress({ storyId: 107, sent: 450, total: 450 });
    expect(engine.getSnapshot().activity).toBeNull();
  });
});

describe('BoardEngine.launch: a story that may be on the server', () => {
  const unclear: [string, BoardApiError][] = [
    ['no connection, or a timeout', network()],
    ['a reply that was lost', new BoardApiError(201, 'network', 'x')],
    ['a refusal that was lost', new BoardApiError(409, 'network', 'x')],
    ['a reply that cannot be read', new BoardApiError(200, 'bad_response', 'x')],
    ['a server in trouble', new BoardApiError(502, 'ttc_unavailable', 'x')],
    ['a failure of no known kind', new BoardApiError(0, 'unknown', 'x')],
  ];

  it.each(unclear)('asks the lists while it is locked, after %s', async (_name, failure) => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    const locked: boolean[] = [];
    engine.subscribe(() => locked.push(engine.lockReason(7) !== null));
    world.createStory.mockImplementationOnce(async () => {
      world.server.stories = [story(7)];
      throw failure;
    });
    await expect(engine.launch(plan(digest))).rejects.toThrow(failure.message);
    expect(engine.lockReason(7)).toBe(LOCKED);
    expect(locked).not.toContain(false);
    expect(world.push).not.toHaveBeenCalled();
    expect(world.state().maybeOnServer).toEqual([]);
  });

  it('ends only once the lists were asked', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    const asked = deferred<{ stories: StoryView[]; accounts: AccountView[] }>();
    world.createStory.mockRejectedValueOnce(network());
    world.overview.mockReturnValueOnce(asked.promise);
    let ended = false;
    const launched = engine.launch(plan(digest)).catch(() => (ended = true));
    await settle();
    expect(ended).toBe(false);
    expect(engine.lockReason(7)).toContain('Đang đưa truyện lên server');
    asked.resolve({ stories: [story(7)], accounts: [account()] });
    await launched;
    expect(engine.lockReason(7)).toBe(LOCKED);
  });

  it('keeps every story that waits for an answer', async () => {
    const { world, engine } = await withoutStory();
    const plans = [plan(await confirmed(engine)), plan(await confirmed(engine, 8), 8)];
    world.createStory.mockRejectedValue(network());
    world.overview.mockRejectedValue(network());
    for (const each of plans) await expect(engine.launch(each)).rejects.toThrow(network().message);
    expect(world.state().maybeOnServer).toEqual([7, 8]);
  });

  it('is not locked when the key changed before the story was sent', async () => {
    const { world, engine } = await withoutStory([account(), account({ username: 'v' })]);
    const digest = await confirmed(engine);
    // A cookie on its way holds the launch back.
    const cookie = deferred<AccountView>();
    world.syncAccount.mockReturnValueOnce(cookie.promise);
    world.logins = [login(2000, { username: 'v' })];
    const synced = engine.accountsChanged();
    const launched = expect(engine.launch(plan(digest))).rejects.toThrow('API key vừa đổi');
    await settle();
    world.key = 'other:key';
    engine.keyChanged();
    await settle();
    world.overview.mockRejectedValue(network());
    cookie.resolve(account({ username: 'v', loggedInAt: 2000 }));
    await Promise.all([synced, launched]);
    expect(world.createStory).not.toHaveBeenCalled();
    expect(engine.lockReason(7)).toBeNull();
  });

  it('is unlocked when the lists say that it is not there', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    world.createStory.mockRejectedValueOnce(network());
    await expect(engine.launch(plan(digest))).rejects.toThrow(network().message);
    expect(engine.lockReason(7)).toBeNull();
  });

  it.each(unclear)('stays locked until the lists can be read, also after a restart: %s', async (_name, failure) => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    world.createStory.mockRejectedValueOnce(failure);
    world.overview.mockRejectedValue(network());
    await expect(engine.launch(plan(digest))).rejects.toThrow(failure.message);
    expect(engine.lockReason(7)).toBe(MAYBE);
    expect(engine.lockReason(8)).toBeNull();
    engine.stop();

    const restarted = world.start();
    expect(restarted.lockReason(7)).toBe(MAYBE);
    await restarted.refresh();
    expect(restarted.lockReason(7)).toBe(MAYBE);
    world.overview.mockImplementation(async () => structuredClone(world.server));
    await restarted.refresh();
    expect(restarted.lockReason(7)).toBeNull();
    expect(world.state().maybeOnServer).toEqual([]);
  });

  it('stays locked when the lists cannot be taken', async () => {
    const world = makeWorld({ maybeOnServer: [7] });
    // A story without settings: the answer looks like lists, and fails only once it is used.
    const broken = { ...story(8), settings: undefined } as unknown as StoryView;
    world.overview.mockResolvedValueOnce({ stories: [broken], accounts: [] });
    const engine = world.start();
    await engine.refresh();
    expect(engine.getSnapshot()).toMatchObject({ stories: [], refreshedAt: null });
    expect(engine.lockReason(7)).toBe(MAYBE);

    await engine.refresh();
    expect(engine.lockReason(7)).toBeNull();
    expect(world.state().maybeOnServer).toEqual([]);
  });

  it('does not believe a list that was asked for before the story was sent', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    const creating = deferred<StoryView>();
    world.createStory.mockReturnValueOnce(creating.promise);
    const launched = expect(engine.launch(plan(digest))).rejects.toThrow(network().message);
    await settle();
    const early = deferred<{ stories: StoryView[]; accounts: AccountView[] }>();
    world.overview.mockReturnValueOnce(early.promise).mockRejectedValue(network());
    void engine.refresh();
    creating.reject(network());
    await settle();
    early.resolve({ stories: [], accounts: [account()] });
    await launched;
    expect(engine.lockReason(7)).toBe(MAYBE);
  });

  it('stays locked when the key goes away before the answer', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    const creating = deferred<StoryView>();
    world.createStory.mockReturnValueOnce(creating.promise);
    const launched = expect(engine.launch(plan(digest))).rejects.toThrow('API key vừa đổi');
    await settle();
    world.key = '';
    engine.keyChanged();
    world.server.stories = [story(7)];
    creating.resolve(story(7));
    await launched;
    expect(engine.lockReason(7)).toBe(MAYBE);

    // Another key of the same user.
    world.key = 'me:new-key';
    engine.keyChanged();
    expect(engine.lockReason(7)).toBe(MAYBE);
    await settle();
    expect(engine.lockReason(7)).toBe(LOCKED);
    expect(world.state().maybeOnServer).toEqual([]);
  });

  it('stays locked when the app stops before the answer', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    const creating = deferred<StoryView>();
    world.createStory.mockReturnValueOnce(creating.promise);
    const launched = expect(engine.launch(plan(digest))).rejects.toThrow(network().message);
    await settle();
    engine.stop();
    creating.reject(network());
    await launched;
    expect(world.start().lockReason(7)).toBe(MAYBE);
  });

  it('is settled by a launch that works: removing the story then unlocks it', async () => {
    const { world, engine } = await withoutStory();
    const digest = await confirmed(engine);
    world.createStory.mockRejectedValueOnce(network());
    world.overview.mockRejectedValue(network());
    await expect(engine.launch(plan(digest))).rejects.toThrow(network().message);
    await engine.launch(plan(digest));
    expect(engine.lockReason(7)).toBe(LOCKED);
    await engine.remove(7);
    expect(engine.lockReason(7)).toBeNull();
  });

  it('can be forgotten when the server cannot be asked', async () => {
    const world = makeWorld({ maybeOnServer: [7, 8] });
    const engine = world.start();
    engine.forget(7);
    expect(engine.lockReason(7)).toBe(MAYBE);
    world.key = '';
    engine.keyChanged();
    engine.forget(7);
    expect(engine.lockReason(7)).toBeNull();
    expect(engine.lockReason(8)).toBe(MAYBE);
    expect(world.state().maybeOnServer).toEqual([8]);
  });
});

describe('BoardEngine.push', () => {
  it('sends the originals, remembers the folder and takes the answer', async () => {
    const { world, engine } = await withStory({ originalsTotal: 5 });
    const digest = await confirmed(engine);
    expect(await engine.push(7, digest)).toEqual({ sent: 2, total: 6 });
    expect(world.push.mock.calls[0].slice(0, 3)).toEqual(['me:secret-key', 107, 'headings']);
    expect(world.push.mock.calls[0][3]).toHaveLength(6);
    expect(engine.storyOf(7)?.originalsTotal).toBe(6);
    const first = folderDigest(world);
    expect(world.state()).toMatchObject({ stories: [{ originalsTotal: 6 }, {}], pushed: { 7: first } });

    world.files = folder(3);
    await engine.push(8, await confirmed(engine, 8));
    expect(world.state().pushed).toEqual({ 7: first, 8: folderDigest(world) });
  });

  it('sends nothing when the folder changed, or cannot be read any more', async () => {
    const { world, engine } = await withStory();
    const digest = await confirmed(engine);
    world.files = folder(5);
    await expect(engine.push(7, digest)).rejects.toThrow(CHANGED);
    world.files = [];
    await expect(engine.push(7, digest)).rejects.toThrow('Folder không có file .txt');
    expect(world.sent()).toEqual([]);
    expect(world.state().pushed).toEqual({});
  });

  it('sends nothing when the server got more chapters, or another cut, after the check', async () => {
    const { world, engine } = await withStory({ originalsTotal: 6 });
    for (const now of [story(7, { originalsTotal: 10 }), story(7, { originalsTotal: 10 }, { maxWords: 2000 })]) {
      const digest = await confirmed(engine);
      world.server.stories = [now];
      await engine.refresh();
      await expect(engine.push(7, digest)).rejects.toThrow(CHANGED);
    }
    expect(world.sent()).toEqual([]);
    await engine.push(7, await confirmed(engine));
    expect(world.push).toHaveBeenCalledTimes(1);
  });

  it('asks for the list first when the check had to do with the one of an earlier run', async () => {
    const world = makeWorld({ stories: [story(7, { originalsTotal: 6 })], accounts: [account()] });
    world.server.stories = [story(7, { originalsTotal: 10 })];
    world.overview.mockRejectedValueOnce(network());
    const engine = world.start();
    const digest = await confirmed(engine);
    await expect(engine.push(7, digest)).rejects.toThrow(CHANGED);
    expect(world.sent()).toEqual([]);
  });

  it('is not stopped by an edit that was not saved: the server does not have it', async () => {
    const { world, engine } = await withStory();
    const digest = await confirmed(engine);
    world.edit(7, { maxWords: 1500 });
    await engine.push(7, digest);
    expect(world.push).toHaveBeenCalledTimes(1);
  });

  it('no longer knows what the server has when a push got no answer', async () => {
    const { world, engine } = await withStory();
    await engine.push(7, await confirmed(engine));
    const before = world.files;
    world.files = folder(6, { 3: 'Chương 3: Khác' });
    const digest = await confirmed(engine);
    // The server took the new folder; only the answer was lost.
    world.push.mockRejectedValueOnce(network());
    await expect(engine.push(7, digest)).rejects.toThrow(network().message);
    expect(world.state().pushed).toEqual({});
    expect(engine.getSnapshot().activity).toBeNull();

    // So the folder of the first push is not what the server has.
    world.files = before;
    expect(await engine.check(7, 'u')).toMatchObject({ kind: 'ready' });
  });

  it('forgets the last folder only when something was sent', async () => {
    const { world, engine } = await withStory();
    await engine.push(7, await confirmed(engine));
    const pushed = { 7: folderDigest(world) };
    await expect(engine.push(7, 'x')).rejects.toThrow(CHANGED);
    expect(world.state().pushed).toEqual(pushed);
  });
});

describe('BoardEngine: settings of a story', () => {
  it('sends only what differs from the server', async () => {
    const { world, engine } = await withStory();
    world.edit(7, { maxWords: 1500 }, { chapterPrice: 90 });
    await engine.saveSettings(7, { initialBatch: 100, perTurn: 3 });
    expect(world.updateSettings.mock.calls).toEqual([['me:secret-key', 107, { maxWords: 1500, chapterPrice: 90, perTurn: 3 }]]);
    expect(engine.storyOf(7)?.settings).toMatchObject({ maxWords: 1500, chapterPrice: 90, perTurn: 3 });
    expect(world.settingsFor(7).splitter.maxWords).toBe(1500);

    await engine.saveSettings(7);
    expect(world.updateSettings).toHaveBeenCalledTimes(1);

    // Two presses: the second finds it done.
    world.edit(7, { maxWords: 1600 });
    await Promise.all([engine.saveSettings(7), engine.saveSettings(7)]);
    expect(world.updateSettings).toHaveBeenCalledTimes(2);
  });

  it('keeps the edits when the server refuses them', async () => {
    const { world, engine } = await withStory();
    world.edit(7, { maxWords: 50 });
    world.writeBookSettings.mockClear();
    world.updateSettings.mockRejectedValueOnce(new BoardApiError(400, 'invalid_settings', 'maxWords phải từ 100 đến 100000', { field: 'maxWords' }));
    await expect(engine.saveSettings(7)).rejects.toThrow('maxWords phải từ 100');
    expect(world.writeBookSettings).not.toHaveBeenCalled();
    expect(world.settingsFor(7).splitter.maxWords).toBe(50);
    expect(engine.storyOf(7)?.settings.maxWords).toBe(1700);
  });

  it('sends what was there at the press, not what is typed or changed on the web while it waits', async () => {
    const { world, engine } = await withStory();
    world.edit(7, { maxWords: 1500 });
    const pausing = deferred<StoryView>();
    world.storyAction.mockReturnValueOnce(pausing.promise);
    const paused = engine.pause(8);
    const saved = engine.saveSettings(7);
    await settle();
    world.edit(7, { maxWords: 15 });
    world.server.stories = [story(7, {}, { minWords: 900 }), story(8)];
    await engine.refresh();
    pausing.resolve(story(8, { status: 'paused' }));
    await Promise.all([paused, saved]);
    expect(world.updateSettings.mock.calls).toEqual([['me:secret-key', 107, { maxWords: 1500 }]]);
    expect(world.settingsFor(7).splitter).toMatchObject({ maxWords: 15, minWords: 900 });
  });

  it('keeps an edit that was put back before the answer came', async () => {
    const { world, engine } = await withStory();
    world.edit(7, { maxWords: 1500, minWords: 900 });
    const saving = deferred<StoryView>();
    world.updateSettings.mockReturnValueOnce(saving.promise);
    const saved = engine.saveSettings(7);
    await settle();
    world.edit(7, { maxWords: 1700 });
    // A refresh may bring the new value before the answer does.
    world.server.stories = [story(7, {}, { maxWords: 1500, minWords: 900, chapterPrice: 90 }), story(8)];
    await engine.refresh();
    expect(world.settingsFor(7).splitter.maxWords).toBe(1700);
    saving.resolve(world.server.stories[0]);
    await saved;
    expect(world.settingsFor(7).splitter).toMatchObject({ maxWords: 1700, minWords: 900 });
    expect(world.settingsFor(7).ttcUploader.chapterPrice).toBe(90);
    // Not saved: the next press sends it.
    await engine.saveSettings(7);
    expect(world.updateSettings.mock.calls[1]).toEqual(['me:secret-key', 107, { maxWords: 1700 }]);
  });

  it('still follows the server on another story while settings are on their way', async () => {
    const { world, engine } = await withStory();
    world.edit(7, { maxWords: 1500 });
    const saving = deferred<StoryView>();
    world.updateSettings.mockReturnValueOnce(saving.promise);
    const saved = engine.saveSettings(7);
    await settle();
    world.server.stories = [story(7), story(8, {}, { maxWords: 1500 })];
    await engine.refresh();
    expect(world.settingsFor(8).splitter.maxWords).toBe(1500);
    saving.resolve(story(7, {}, { maxWords: 1500 }));
    await saved;
  });

  it('keeps it also when the answer is the first to bring the new value', async () => {
    const { world, engine } = await withStory();
    world.edit(7, { maxWords: 1500 });
    const saving = deferred<StoryView>();
    world.updateSettings.mockReturnValueOnce(saving.promise);
    const saved = engine.saveSettings(7);
    await settle();
    world.edit(7, { maxWords: 1700 });
    saving.resolve(story(7, {}, { maxWords: 1500 }));
    await saved;
    expect(engine.storyOf(7)?.settings.maxWords).toBe(1500);
    expect(world.settingsFor(7).splitter.maxWords).toBe(1700);

    // From then on a change made on the web is followed again.
    world.edit(7, { maxWords: 1500 });
    world.server.stories = [story(7, {}, { maxWords: 2000 }), story(8)];
    await engine.refresh();
    expect(world.settingsFor(7).splitter.maxWords).toBe(2000);
    world.server.stories = [story(7, {}, { maxWords: 1500 }), story(8)];
    await engine.refresh();
    expect(world.settingsFor(7).splitter.maxWords).toBe(1500);
  });

  it('undoes the edits', async () => {
    const { world, engine } = await withStory({}, { maxWords: 2000, unlockTimer: '1d' });
    world.edit(7, { maxWords: 1500 }, { unlockTimer: '' });
    engine.undoSettings(7);
    expect(diffSettings(engine.storyOf(7)!.settings, sharedFromApp(world.settingsFor(7)))).toEqual({});
    world.writeBookSettings.mockClear();
    engine.undoSettings(9);
    expect(world.writeBookSettings).not.toHaveBeenCalled();
    expect(world.sent()).toEqual([]);
  });

  it('never sends settings with another command', async () => {
    const { world, engine } = await withStory();
    world.edit(7, { maxWords: 1500 });
    await engine.push(7, await confirmed(engine));
    await engine.pause(7);
    await engine.resume(7);
    expect(world.updateSettings).not.toHaveBeenCalled();
    expect(world.settingsFor(7).splitter.maxWords).toBe(1500);
  });
});

describe('BoardEngine: pause, resume and remove', () => {
  it('pauses and resumes', async () => {
    const { world, engine } = await withStory();
    await engine.pause(7);
    expect(engine.storyOf(7)?.status).toBe('paused');
    await engine.resume(7);
    expect(engine.storyOf(7)?.status).toBe('running');
    expect(world.storyAction.mock.calls).toEqual([
      ['me:secret-key', 107, 'pause'],
      ['me:secret-key', 107, 'resume'],
    ]);
  });

  it('asks for a repost from a chapter and takes the request back', async () => {
    const { world, engine } = await withStory();
    expect(engine.storyOf(7)?.resyncFrom ?? null).toBeNull();
    await engine.requestResync(7, 30);
    expect(engine.storyOf(7)?.resyncFrom).toBe(30);
    await engine.cancelResync(7);
    expect(engine.storyOf(7)?.resyncFrom).toBeNull();
    expect(world.storyResync.mock.calls).toEqual([
      ['me:secret-key', 107, 30],
      ['me:secret-key', 107, null],
    ]);
  });

  it('keeps the story as it was when the server refuses a repost', async () => {
    const { world, engine } = await withStory();
    world.storyResync.mockRejectedValueOnce(new BoardApiError(400, 'not_on_ttc', 'Chương 500 chưa lên TTC'));
    await expect(engine.requestResync(7, 500)).rejects.toMatchObject({ code: 'not_on_ttc' });
    expect(engine.storyOf(7)?.resyncFrom ?? null).toBeNull();
    expect(engine.storyOf(7)?.status).toBe('running');
  });

  it('removes: unlocked, its folder forgotten, the settings those of the chapters on TTC', async () => {
    const { world, engine } = await withStory({}, { maxWords: 2000 });
    await engine.push(7, await confirmed(engine));
    world.edit(7, { maxWords: 1500 });
    await engine.remove(7);
    expect(world.removeStory.mock.calls).toEqual([['me:secret-key', 107]]);
    expect(engine.lockReason(7)).toBeNull();
    expect(engine.lockReason(8)).toBe(LOCKED);
    expect(world.state()).toMatchObject({ stories: [{ ttcBookId: 8 }], pushed: {} });
    expect(world.settingsFor(7).splitter.maxWords).toBe(2000);
  });

  it('undoes the edits also when a refresh noticed the removal first', async () => {
    const { world, engine } = await withStory({}, { maxWords: 2000 });
    world.edit(7, { maxWords: 1500 });
    const removing = deferred<{ deleted: boolean }>();
    world.removeStory.mockReturnValueOnce(removing.promise);
    const removed = engine.remove(7);
    await settle();
    world.server.stories = [story(8)];
    await engine.refresh();
    removing.resolve({ deleted: true });
    await removed;
    expect(world.settingsFor(7).splitter.maxWords).toBe(2000);
    expect(engine.getSnapshot().stories.map((s) => s.ttcBookId)).toEqual([8]);
  });

  it('removes a story that the server has no more', async () => {
    const { world, engine } = await withStory({}, { maxWords: 2000 });
    world.edit(7, { maxWords: 1500 });
    world.server.stories = [story(8)];
    const gone = new BoardApiError(404, 'not_found', 'Không tìm thấy truyện');
    world.removeStory.mockRejectedValueOnce(gone).mockRejectedValueOnce(gone);

    // Without a list to confirm it, the story may be one of another user: it stays.
    world.overview.mockRejectedValueOnce(network());
    await expect(engine.remove(7)).rejects.toThrow('Không tìm thấy truyện');
    expect(engine.lockReason(7)).toBe(LOCKED);
    expect(world.settingsFor(7).splitter.maxWords).toBe(1500);

    await engine.remove(7);
    expect(engine.lockReason(7)).toBeNull();
    expect(world.settingsFor(7).splitter.maxWords).toBe(2000);
  });

  it.each<[string, (world: ReturnType<typeof makeWorld>, engine: BoardEngine) => Promise<unknown>]>([
    ['removed on the web', (_, engine) => engine.refresh()],
    ['removed on the web while the app was closed', (world, engine) => (engine.stop(), world.start().refresh())],
    ['forgotten', async (world, engine) => {
      world.key = '';
      engine.keyChanged();
      engine.forget(7);
    }],
    ['of another user than the new key', async (world, engine) => {
      world.key = 'other:key';
      engine.keyChanged();
      await settle();
    }],
  ])('undoes the edits of a story that leaves the lists: %s', async (_name, leave) => {
    const { world, engine } = await withStory({}, { maxWords: 2000, skipChapters: 3 });
    world.edit(7, { maxWords: 1500 }, { skipChapters: 0, folderPath: 'D:/truyen/7' });
    world.edit(8, { maxWords: 1234 });
    world.server.stories = [story(8)];
    await leave(world, engine);
    expect(world.state().stories.map((s) => s.ttcBookId)).toEqual([8]);
    expect(world.settingsFor(7).splitter.maxWords).toBe(2000);
    expect(world.settingsFor(7).ttcUploader).toMatchObject({ skipChapters: 3, folderPath: 'D:/truyen/7' });
    expect(world.settingsFor(8).splitter.maxWords).toBe(1234);
  });

  it('changes nothing here when the server does not remove it', async () => {
    const { world, engine } = await withStory();
    await engine.push(7, await confirmed(engine));
    world.edit(7, { maxWords: 1500 });
    world.writeBookSettings.mockClear();
    world.removeStory.mockRejectedValueOnce(network());
    world.overview.mockClear();
    await expect(engine.remove(7)).rejects.toThrow(network().message);
    expect(world.overview).not.toHaveBeenCalled();
    expect(engine.lockReason(7)).toBe(LOCKED);
    expect(world.writeBookSettings).not.toHaveBeenCalled();
    expect(world.settingsFor(7).splitter.maxWords).toBe(1500);
    expect(world.state().pushed).toEqual({ 7: folderDigest(world) });
  });
});

describe('BoardEngine.parts', () => {
  it('asks for the chapters of the story by its id on the server, without waiting for a command', async () => {
    const { world, engine } = await withStory();
    const pausing = deferred<StoryView>();
    world.storyAction.mockReturnValueOnce(pausing.promise);
    const paused = engine.pause(7);
    await settle();
    expect(await engine.parts(7)).toEqual([{ index: 1, title: 'Chương 1', wordCount: 100 }]);
    expect(world.storyParts.mock.calls).toEqual([['me:secret-key', 107]]);
    expect(engine.getSnapshot().busyBooks).toEqual([7]);
    pausing.resolve(story(7, { status: 'paused' }));
    await paused;
  });

  it('asks nothing for a story that is not there, or without a key', async () => {
    const { world, engine } = await withStory();
    await expect(engine.parts(99)).rejects.toMatchObject({ code: 'not_on_server' });
    world.key = '';
    await expect(engine.parts(7)).rejects.toMatchObject({ code: 'no_key' });
    expect(world.storyParts).not.toHaveBeenCalled();
  });

  it('gives no answer that was asked for with another key', async () => {
    const { world, engine } = await withStory();
    const late = deferred<StoryPart[]>();
    world.storyParts.mockReturnValueOnce(late.promise);
    const refused = expect(engine.parts(7)).rejects.toThrow('API key vừa đổi');
    world.key = 'other:key';
    late.resolve([]);
    await refused;
  });
});

describe('BoardEngine.check and short chapters', () => {
  it('reads the folder with the switch of the story on the server, not the one here', async () => {
    const { world, engine } = await withStory({}, { skipShortChapters: true });
    world.edit(7, {}, { skipShortChapters: false });
    await engine.check(7, 'u');
    expect(world.parser.manifestInfo.mock.calls[0][1]).toMatchObject({ skipShortChapters: true });
  });
});

describe('BoardEngine.skipped', () => {
  it('asks for the left-out chapters of the story by its id on the server', async () => {
    const { world, engine } = await withStory();
    expect(await engine.skipped(7)).toEqual([{ originalNo: 2, title: 'Lời tác giả', wordCount: 120, after: 1 }]);
    expect(world.storySkipped.mock.calls).toEqual([['me:secret-key', 107]]);
    await expect(engine.skipped(99)).rejects.toMatchObject({ code: 'not_on_server' });
  });
});

describe('BoardEngine.history', () => {
  it('asks with the key in use, and nothing without one', async () => {
    const { world, engine } = await withStory();
    expect(await engine.history()).toEqual([]);
    expect(world.history.mock.calls).toEqual([['me:secret-key']]);
    world.key = '';
    await expect(engine.history()).rejects.toMatchObject({ code: 'no_key' });
    expect(world.history).toHaveBeenCalledTimes(1);
  });
});

describe('BoardEngine.setStoryGap', () => {
  it('saves it, then shows the turns the server moved', async () => {
    const world = makeWorld();
    world.server.stories = [story(7)];
    world.server.accounts = [account()];
    const engine = world.start();
    await world.fire();
    await engine.setStoryGap('u', 12);
    expect(world.setStoryGap.mock.calls).toEqual([['me:secret-key', 'u', 12]]);
    expect(engine.getSnapshot().accounts[0].storyGapMinutes).toBe(12);
    expect(engine.storyOf(7)?.nextTurnAt).toBe(12 * 60_000);
  });

  it('rejects without a key, and changes nothing when the server refuses', async () => {
    const world = makeWorld();
    world.server.accounts = [account()];
    const engine = world.start();
    await world.fire();
    world.setStoryGap.mockRejectedValueOnce(network());
    await expect(engine.setStoryGap('u', 12)).rejects.toMatchObject({ code: 'network' });
    expect(engine.getSnapshot().accounts[0].storyGapMinutes).toBe(5);
    world.key = '';
    await expect(engine.setStoryGap('u', 12)).rejects.toMatchObject({ code: 'no_key' });
  });
});

describe('BoardEngine: commands', () => {
  /** Each command, on story 7. */
  const commands: [string, (engine: BoardEngine, digest: string) => Promise<unknown>][] = [
    ['launch', (e, digest) => e.launch(plan(digest))],
    ['push', (e, digest) => e.push(7, digest)],
    ['saveSettings', (e) => e.saveSettings(7, { perTurn: 5 })],
    ['pause', (e) => e.pause(7)],
    ['resume', (e) => e.resume(7)],
    ['remove', (e) => e.remove(7)],
  ];

  it('run one after another, and a failed one does not stop the next', async () => {
    const { world, engine } = await withStory();
    const digests = [await confirmed(engine), await confirmed(engine, 8)];
    const first = deferred<never>();
    world.push.mockReturnValueOnce(first.promise);
    const pushed7 = engine.push(7, digests[0]);
    const pushed8 = engine.push(8, digests[1]);
    const paused = engine.pause(7);
    await settle();
    expect(world.push).toHaveBeenCalledTimes(1);
    expect(world.storyAction).not.toHaveBeenCalled();
    expect(engine.getSnapshot().activity).toEqual({ bookId: 7, text: 'Đang đẩy chương' });

    first.reject(network());
    await expect(pushed7).rejects.toThrow(network().message);
    await Promise.all([pushed8, paused]);
    expect(world.push.mock.calls.map((call) => call[1])).toEqual([107, 108]);
    expect(world.state().pushed).toEqual({ 8: folderDigest(world) });
    expect(engine.storyOf(7)?.status).toBe('paused');
  });

  it('lists the books that have a command waiting or at work, each once', async () => {
    const { world, engine } = await withStory();
    const digest = await confirmed(engine);
    const pushing = deferred<never>();
    world.push.mockReturnValueOnce(pushing.promise);
    const seen: number[][] = [];
    engine.subscribe(() => {
      const { busyBooks } = engine.getSnapshot();
      if (String(seen.at(-1)) !== String(busyBooks)) seen.push(busyBooks);
    });
    const pushed = expect(engine.push(7, digest)).rejects.toThrow(network().message);
    const others = [engine.pause(8), engine.resume(8)];
    // From the call itself: none of them is at work yet.
    expect(engine.getSnapshot()).toMatchObject({ activity: null, busyBooks: [7, 8] });
    await settle();
    expect(engine.getSnapshot()).toMatchObject({ activity: { bookId: 7 }, busyBooks: [7, 8] });
    const resuming = deferred<StoryView>();
    world.storyAction.mockResolvedValueOnce(story(8, { status: 'paused' })).mockReturnValueOnce(resuming.promise);
    pushing.reject(network());
    await Promise.all([pushed, others[0]]);
    await settle();
    // The first command of the book is over, the second is not.
    expect(engine.getSnapshot()).toMatchObject({ activity: { text: 'Đang chạy lại' }, busyBooks: [8] });
    resuming.resolve(story(8));
    await others[1];
    expect(seen).toEqual([[7], [7, 8], [8], []]);
  });

  it.each(commands)('%s: refuses without a key, and calls nothing', async (_name, run) => {
    const { world, engine } = await withStory();
    const digest = await confirmed(engine);
    world.key = '';
    engine.keyChanged();
    world.readFolder.mockClear();
    await expect(run(engine, digest)).rejects.toThrow('Chưa có API key của server nổi bảng');
    expect(world.sent()).toEqual([]);
    expect(world.readFolder).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toMatchObject({ activity: null, busyBooks: [] });
  });

  it.each(commands.slice(1))('%s: refuses a story that is not on the server', async (_name, run) => {
    const { world, engine } = await withoutStory();
    await expect(run(engine, 'x')).rejects.toThrow('Truyện này không có trên server nổi bảng');
    expect(world.sent()).toEqual([]);
  });

  it.each(commands)('%s: an answer for a key that was replaced is not written', async (name, run) => {
    const { world, engine } = await (name === 'launch' ? withoutStory() : withStory());
    world.edit(7, { minWords: 10 });
    const digest = await confirmed(engine);

    // The server works for the old key; meanwhile the new user's lists come in.
    const calls = [world.createStory, world.push, world.updateSettings, world.storyAction, world.removeStory];
    const late = deferred<never>();
    for (const call of calls) call.mockReturnValue(late.promise);
    const done = run(engine, digest);
    const refused = expect(done).rejects.toThrow('API key vừa đổi');
    await settle();
    expect(world.sent()).toHaveLength(1);
    world.key = 'other:key';
    const theirs = story(7, { id: 900, title: 'Của người khác' }, { maxWords: 3000 });
    world.server.stories = [theirs];
    engine.keyChanged();
    await settle();
    const before = world.saved;

    late.resolve({ ...story(7, { title: 'Cũ' }), story: story(7, { title: 'Cũ' }), sent: 1, total: 6, deleted: true } as never);
    await refused;
    expect(engine.getSnapshot()).toMatchObject({ stories: [theirs], activity: null });
    expect(world.saved).toBe(before);
    expect(world.settingsFor(7).splitter.maxWords).toBe(3000);
    expect(world.sent()).toHaveLength(1);
  });

  it('a command that waits is not run with another key', async () => {
    const { world, engine } = await withStory();
    const pausing = deferred<StoryView>();
    world.storyAction.mockReturnValueOnce(pausing.promise);
    const paused = engine.pause(8);
    const removed = expect(engine.remove(7)).rejects.toThrow('API key vừa đổi');
    await settle();
    world.key = 'other:key';
    world.server.stories = [];
    engine.keyChanged();
    await settle();
    pausing.resolve(story(8, { status: 'paused' }));
    await expect(paused).rejects.toThrow('API key vừa đổi');
    await removed;
    expect(world.removeStory).not.toHaveBeenCalled();
    expect(engine.getSnapshot().busyBooks).toEqual([]);
  });

  it.each(commands.slice(0, 2))('%s: sends nothing when the key changes while the folder is read', async (name, run) => {
    const { world, engine } = await (name === 'launch' ? withoutStory([]) : withStory());
    const digest = await confirmed(engine);
    const reading = deferred<ChapterFile[]>();
    world.readFolder.mockReturnValueOnce(reading.promise);
    const refused = expect(run(engine, digest)).rejects.toThrow('API key vừa đổi');
    await settle();
    world.key = 'other:key';
    world.server.stories = [];
    engine.keyChanged();
    await settle();
    reading.resolve(world.files);
    await refused;
    expect(world.sent()).toEqual([]);
  });

  it('keeps the key out of the store, the snapshot and the errors', async () => {
    const { world, engine } = await withoutStory([]);
    const digest = await confirmed(engine);
    await engine.launch(plan(digest));
    expect(world.saved + JSON.stringify(engine.getSnapshot())).not.toContain('secret-key');
  });
});
