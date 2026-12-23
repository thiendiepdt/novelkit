import type { AppSettings, SplitterSettings, TtcUploaderSettings } from '@/features/settings/types';
import { BOARD_GAP_MINUTES, STORY_GAP_DEFAULT_MINUTES } from './schedule';
import type { AccountView, StorySettings, StoryView } from './types';

/** Settings both the server and this app have. The pace is only the server's. */
export const SHARED_FIELDS = [
  'enableSplit',
  'maxWords',
  'minWords',
  'roundUp',
  'splitFromChapter',
  'skipChapters',
  'skipShortChapters',
  'chapterPrice',
  'vipFromChapter',
  'vipMinWords',
  'unlockTimer',
] as const;

/** The ones that decide how chapters are cut. */
export const SPLIT_FIELDS = ['enableSplit', 'maxWords', 'minWords', 'roundUp', 'splitFromChapter', 'skipChapters', 'skipShortChapters'] as const;

/** When and how many chapters the server posts. */
export type Pace = Pick<StorySettings, 'initialBatch' | 'perTurn' | 'turnGapMinutes' | 'postWindows'>;
export const DEFAULT_PACE: Pace = { initialBatch: 100, perTurn: 1, turnGapMinutes: BOARD_GAP_MINUTES, postWindows: '' };

export type SharedSettings = Pick<StorySettings, (typeof SHARED_FIELDS)[number]>;
export type SplitSettings = Pick<StorySettings, (typeof SPLIT_FIELDS)[number]>;

export function sharedFromApp(settings: AppSettings): SharedSettings {
  const { maxWords, minWords, roundUp } = settings.splitter;
  const { enableSplit, splitFromChapter, skipChapters, skipShortChapters, chapterPrice, vipFromChapter, vipMinWords, unlockTimer } =
    settings.ttcUploader;
  return {
    enableSplit,
    maxWords,
    minWords,
    roundUp,
    splitFromChapter,
    skipChapters,
    skipShortChapters,
    chapterPrice,
    vipFromChapter,
    vipMinWords,
    unlockTimer,
  };
}

/** The reverse of `sharedFromApp` for a patch: its fields, by the per-book section that holds them. */
export function bookSections(patch: Partial<SharedSettings>): {
  splitter: Partial<SplitterSettings>;
  ttcUploader: Partial<TtcUploaderSettings>;
} {
  const { maxWords, minWords, roundUp, ...ttcUploader } = patch;
  return {
    // Only fields that are there: one set to undefined would hide the global setting.
    splitter: {
      ...(maxWords !== undefined && { maxWords }),
      ...(minWords !== undefined && { minWords }),
      ...(roundUp !== undefined && { roundUp }),
    },
    ttcUploader,
  };
}

/** Some fields of a story's settings. */
export function pickSettings<K extends keyof StorySettings>(
  settings: Pick<StorySettings, K>,
  fields: readonly K[],
): Pick<StorySettings, K> {
  return Object.fromEntries(fields.map((field) => [field, settings[field]])) as Pick<StorySettings, K>;
}

/** Fields of `next` that differ from `base`. */
export function diffSettings<T extends Partial<StorySettings>>(base: StorySettings, next: T): Partial<T> {
  const fields = Object.keys(next) as (keyof T & keyof StorySettings)[];
  return Object.fromEntries(
    fields.filter((field) => (next[field] as unknown) !== base[field]).map((field) => [field, next[field]]),
  ) as Partial<T>;
}

/**
 * What the local per-book settings must take from the server; fields with an unsaved edit are
 * left out. A field was edited when it differs from what the server gave last (`previous`).
 * A story seen for the first time takes every field, also the equal ones: they become its own
 * values, so a later change of the global settings is not taken for an edit of the story.
 *
 * @param sent - values this machine is sending: when one comes back, the server took it and did
 *   not change the field by itself, so a local value that differs was edited since
 */
export function mirrorPatch(
  previous: StoryView | undefined,
  next: StoryView,
  local: SharedSettings,
  sent: Partial<StorySettings> = {},
): Partial<SharedSettings> {
  const fields = SHARED_FIELDS.filter((field) => {
    const value = next.settings[field];
    return !previous || (local[field] === previous.settings[field] && local[field] !== value && sent[field] !== value);
  });
  return pickSettings(next.settings, fields);
}

export interface BoardAlert {
  key: string;
  title: string;
  body: string;
  bookId?: number;
  username?: string;
}

const accountKey = (account: AccountView) => `account:${account.username}`;
const storyKey = (story: StoryView) => `story:${story.id}`;

const loggedOut = (accounts: AccountView[]) => accounts.filter((a) => a.status === 'needs_login');
const failed = (stories: StoryView[]) => stories.filter((s) => s.status === 'error');

/** What the user must act on. A story whose account needs a login waits for that: one alert, not two. */
export function alertsOf(stories: StoryView[], accounts: AccountView[]): BoardAlert[] {
  const waiting = new Set(loggedOut(accounts).map((a) => a.username));
  return [
    ...loggedOut(accounts).map((a) => ({
      key: accountKey(a),
      title: 'Cần đăng nhập lại TTC',
      body: `Server nổi bảng không dùng được tài khoản ${a.displayName || a.username} nữa. Đăng nhập lại TTC trong NovelKit để server đăng tiếp.`,
      username: a.username,
    })),
    ...failed(stories)
      .filter((s) => !waiting.has(s.account))
      .map((s) => ({
        key: storyKey(s),
        title: 'Nổi bảng qua server đã dừng',
        body: `“${s.title}”: ${s.lastError ?? 'không rõ lý do'}`,
        bookId: s.ttcBookId,
      })),
  ];
}

/** Alert keys of everything still wrong, with the stories `alertsOf` leaves out because of their account. */
export function openIncidents(stories: StoryView[], accounts: AccountView[]): string[] {
  return [...loggedOut(accounts).map(accountKey), ...failed(stories).map(storyKey)];
}

/** What is kept between runs of the app. */
export interface BoardState {
  /** The last lists the server gave. */
  stories: StoryView[];
  accounts: AccountView[];
  /** Digest of the folder last pushed from this machine, per TTC book id. */
  pushed: Record<number, string>;
  /** Keys of the alerts the user was already notified about. */
  alerted: string[];
  /** Book ids of stories whose launch got no clear answer, until the server can be asked. */
  maybeOnServer: number[];
  /** The books of the stories an older app saved were given `skipShortChapters` (`BoardEngine.start`). */
  skipShortGiven: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const isStory = (v: unknown): v is StoryView =>
  isObject(v) && typeof v.id === 'number' && typeof v.ttcBookId === 'number' && isObject(v.settings);
const isAccount = (v: unknown): v is AccountView => isObject(v) && typeof v.username === 'string';

// What was saved by a version of the app, or comes from one of the server, that knew no schedule
// or no leaving out of short chapters yet. The others stay the same objects.
export const completeStory = (story: StoryView): StoryView =>
  story.crowded !== undefined &&
  story.partsSkipped !== undefined &&
  story.settings.postWindows !== undefined &&
  story.settings.turnGapMinutes !== undefined &&
  story.settings.skipShortChapters !== undefined
    ? story
    : {
        ...story,
        settings: { ...DEFAULT_PACE, ...story.settings, skipShortChapters: story.settings.skipShortChapters ?? false },
        crowded: story.crowded ?? false,
        partsSkipped: story.partsSkipped ?? 0,
      };
export const completeAccount = (account: AccountView): AccountView =>
  account.storyGapMinutes !== undefined ? account : { ...account, storyGapMinutes: STORY_GAP_DEFAULT_MINUTES };

/** Unreadable → empty; entries that cannot be used are dropped, the others stay (they lock their story). */
export function loadBoardState(raw: string | null): BoardState {
  let value: unknown = null;
  try {
    value = JSON.parse(raw ?? 'null');
  } catch {
    // Damaged: the next refresh brings the lists back.
  }
  const saved = isObject(value) ? value : {};
  return {
    stories: listOf(saved.stories).filter(isStory).map(completeStory),
    accounts: listOf(saved.accounts).filter(isAccount).map(completeAccount),
    pushed: Object.fromEntries(
      Object.entries(isObject(saved.pushed) ? saved.pushed : {}).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    ),
    alerted: listOf(saved.alerted).filter((key): key is string => typeof key === 'string'),
    maybeOnServer: listOf(saved.maybeOnServer).filter((bookId): bookId is number => typeof bookId === 'number'),
    skipShortGiven: saved.skipShortGiven === true,
  };
}
