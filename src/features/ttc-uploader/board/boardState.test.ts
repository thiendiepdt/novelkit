import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings } from '@/features/settings/types';
import {
  SHARED_FIELDS,
  SPLIT_FIELDS,
  alertsOf,
  bookSections,
  completeStory,
  diffSettings,
  loadBoardState,
  mirrorPatch,
  openIncidents,
  sharedFromApp,
  type SharedSettings,
} from './boardState';
import type { AccountView, StorySettings, StoryView } from './types';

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
  id: 1,
  title: 'Truyện A',
  ttcBookId: 7,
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
  displayName: 'Người Đăng',
  status: 'ok',
  loggedInAt: 1000,
  expiresAt: 2000,
  storyGapMinutes: 5,
  ...patch,
});

const local = (patch: Partial<SharedSettings> = {}): SharedSettings => ({ ...sharedFromApp(DEFAULT_SETTINGS), ...patch });

describe('sharedFromApp and bookSections', () => {
  it('takes each field from the section that holds it, and back', () => {
    const app: AppSettings = {
      ...DEFAULT_SETTINGS,
      splitter: { maxWords: 1, minWords: 2, roundUp: true },
      ttcUploader: {
        ...DEFAULT_SETTINGS.ttcUploader,
        enableSplit: false,
        splitFromChapter: 3,
        skipChapters: 4,
        skipShortChapters: true,
        chapterPrice: 5,
        vipFromChapter: 6,
        vipMinWords: 7,
        unlockTimer: '3d',
      },
    };
    const shared = sharedFromApp(app);
    expect(shared).toEqual({
      enableSplit: false,
      maxWords: 1,
      minWords: 2,
      roundUp: true,
      splitFromChapter: 3,
      skipChapters: 4,
      skipShortChapters: true,
      chapterPrice: 5,
      vipFromChapter: 6,
      vipMinWords: 7,
      unlockTimer: '3d',
    });
    const sections = bookSections(shared);
    expect(sections.splitter).toEqual(app.splitter);
    expect({ ...DEFAULT_SETTINGS.ttcUploader, ...sections.ttcUploader }).toEqual(app.ttcUploader);
  });

  it('names only the fields of the patch: a key with undefined would hide the global value', () => {
    const sections = bookSections({ minWords: 900 });
    expect(Object.keys(sections.splitter)).toEqual(['minWords']);
    expect(Object.keys(sections.ttcUploader)).toEqual([]);
  });
});

describe('skipShortChapters', () => {
  /** A story of an app or server that did not know the switch. */
  const old = (): StoryView => {
    const full = story();
    const older: Partial<StoryView> = { ...full };
    const settings: Partial<StorySettings> = { ...full.settings };
    delete older.partsSkipped;
    delete settings.skipShortChapters;
    return { ...older, settings } as StoryView;
  };

  it('is a setting shared with the server that decides how chapters are cut', () => {
    expect(SHARED_FIELDS).toContain('skipShortChapters');
    expect(SPLIT_FIELDS).toContain('skipShortChapters');
  });

  it('goes from the app to the server and back to its section', () => {
    const app: AppSettings = { ...DEFAULT_SETTINGS, ttcUploader: { ...DEFAULT_SETTINGS.ttcUploader, skipShortChapters: true } };
    expect(sharedFromApp(app).skipShortChapters).toBe(true);
    expect(bookSections({ skipShortChapters: true }).ttcUploader).toEqual({ skipShortChapters: true });
  });

  it('is off, with nothing left out, for a story that knows neither', () => {
    const complete = completeStory(old());
    expect(complete.settings.skipShortChapters).toBe(false);
    expect(complete.partsSkipped).toBe(0);
  });

  it('is filled in when only one of the two is missing', () => {
    const known = story({ partsSkipped: 3 }, { skipShortChapters: true });
    const noCount: Partial<StoryView> = { ...known };
    delete noCount.partsSkipped;
    expect(completeStory(noCount as StoryView)).toEqual({ ...known, partsSkipped: 0 });
    const settings: Partial<StorySettings> = { ...known.settings };
    delete settings.skipShortChapters;
    expect(completeStory({ ...known, settings } as StoryView)).toEqual({ ...known, settings: { ...known.settings, skipShortChapters: false } });
  });

  it('keeps the values that are there', () => {
    const known = story({ partsSkipped: 3 }, { skipShortChapters: true });
    expect(completeStory(known)).toBe(known);
    expect(completeStory({ ...known, crowded: undefined } as unknown as StoryView)).toEqual(known);
  });

  it('does not make a story of an older server look edited', () => {
    expect(diffSettings(completeStory(old()).settings, sharedFromApp(DEFAULT_SETTINGS))).not.toHaveProperty('skipShortChapters');
  });
});

describe('diffSettings', () => {
  it('keeps the fields that differ', () => {
    expect(diffSettings(SERVER, local())).toEqual({});
    expect(diffSettings(SERVER, { ...local({ maxWords: 1500, unlockTimer: '8h' }), perTurn: 2 })).toEqual({
      maxWords: 1500,
      unlockTimer: '8h',
      perTurn: 2,
    });
  });
});

describe('mirrorPatch', () => {
  it('takes every shared field when the story was not known, also those that are equal now', () => {
    const next = story({}, { maxWords: 2000, enableSplit: false, unlockTimer: '1d' });
    expect(mirrorPatch(undefined, next, local({ chapterPrice: 90 }))).toEqual({
      enableSplit: false,
      maxWords: 2000,
      minWords: 1000,
      roundUp: false,
      splitFromChapter: 1,
      skipChapters: 0,
      skipShortChapters: false,
      chapterPrice: 0,
      vipFromChapter: 51,
      vipMinWords: 1450,
      unlockTimer: '1d',
    });
  });

  it('follows the server on a field that was not edited', () => {
    expect(mirrorPatch(story(), story({}, { maxWords: 2000 }), local())).toEqual({ maxWords: 2000 });
  });

  it('keeps an unsaved edit while the other fields follow', () => {
    expect(mirrorPatch(story(), story({}, { minWords: 900 }), local({ maxWords: 1500 }))).toEqual({ minWords: 900 });
    // Even when the server changed that very field.
    expect(mirrorPatch(story(), story({}, { maxWords: 2000 }), local({ maxWords: 1500 }))).toEqual({});
  });

  it('leaves a field alone when the server only confirms what was sent: it was edited again since', () => {
    const next = story({}, { maxWords: 1500, minWords: 900 });
    expect(mirrorPatch(story(), next, local(), { maxWords: 1500 })).toEqual({ minWords: 900 });
    // The server has another value than the one sent: not the answer to it.
    expect(mirrorPatch(story(), next, local(), { maxWords: 1600 })).toEqual({ maxWords: 1500, minWords: 900 });
  });

  it('never includes the pace, which only the server has', () => {
    const first = mirrorPatch(undefined, story({}, { perTurn: 5, initialBatch: 0 }), local());
    expect(Object.keys(first).sort()).toEqual([...SHARED_FIELDS].sort());
    expect(mirrorPatch(story(), story({}, { perTurn: 5, initialBatch: 0 }), local())).toEqual({});
  });
});

describe('alertsOf', () => {
  it('reports an account that needs a login', () => {
    const [alert, ...rest] = alertsOf([], [account({ status: 'needs_login' }), account({ username: 'v' })]);
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ key: 'account:u', username: 'u' });
    expect(alert.body).toContain('Người Đăng');
  });

  it('reports a story in error with its reason', () => {
    const stories = [story({ id: 12, status: 'error', lastError: 'TTC từ chối' }), story({ id: 13, status: 'paused' })];
    const [alert, ...rest] = alertsOf(stories, [account()]);
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ key: 'story:12', bookId: 7 });
    expect(alert.body).toContain('Truyện A');
    expect(alert.body).toContain('TTC từ chối');
  });

  it('reports only the account when a story in error waits for its login', () => {
    const stories = [story({ id: 12, status: 'error', lastError: 'x' })];
    const accounts = [account({ status: 'needs_login' })];
    expect(alertsOf(stories, accounts).map((a) => a.key)).toEqual(['account:u']);
    // The story's own trouble is hidden, not over.
    expect(openIncidents(stories, accounts)).toEqual(['account:u', 'story:12']);
  });
});

describe('loadBoardState', () => {
  const EMPTY = { stories: [], accounts: [], pushed: {}, alerted: [], maybeOnServer: [], skipShortGiven: false };

  it('gives back what was saved', () => {
    const state = { stories: [story()], accounts: [account()], pushed: { 7: 'abc' }, alerted: ['story:1'], maybeOnServer: [9], skipShortGiven: true };
    expect(loadBoardState(JSON.stringify(state))).toEqual(state);
  });

  it('reads a store of before `maybeOnServer` and `skipShortGiven`', () => {
    const state = { stories: [story()], accounts: [account()], pushed: { 7: 'abc' }, alerted: ['story:1'] };
    expect(loadBoardState(JSON.stringify(state))).toEqual({ ...state, maybeOnServer: [], skipShortGiven: false });
  });

  it.each([[null], ['not json'], ['null'], ['[]'], ['{"stories":5,"accounts":"x","pushed":[1],"alerted":{}}']])(
    'is empty for %s',
    (raw) => {
      expect(loadBoardState(raw)).toEqual(EMPTY);
    },
  );

  it('gives the stories and accounts of before the schedule its defaults', () => {
    // `undefined` is left out of the JSON.
    const settings = { ...story().settings, turnGapMinutes: undefined, postWindows: undefined };
    const raw = JSON.stringify({
      stories: [{ ...story(), crowded: undefined, settings }],
      accounts: [{ ...account(), storyGapMinutes: undefined }],
    });
    expect(loadBoardState(raw)).toEqual({ ...EMPTY, stories: [story()], accounts: [account()] });
  });

  it('drops only the entries it cannot use', () => {
    const raw = JSON.stringify({
      stories: [null, { ttcBookId: 3 }, story()],
      accounts: [{}, account()],
      pushed: { 7: 'abc', 8: 1 },
      alerted: [1, 'story:1'],
      maybeOnServer: ['7', 9, null],
    });
    expect(loadBoardState(raw)).toEqual({
      stories: [story()],
      accounts: [account()],
      pushed: { 7: 'abc' },
      alerted: ['story:1'],
      maybeOnServer: [9],
      skipShortGiven: false,
    });
  });
});
