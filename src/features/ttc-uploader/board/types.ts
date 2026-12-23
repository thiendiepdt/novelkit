// Copied from ttc-uploader/shared/types.ts (the update-board server). Keep in step with it.

/** Hẹn giờ mở khoá chương VIP trên TTC. */
export type UnlockTimer = '' | '8h' | '1d' | '3d' | '7d';

/** Cách đọc folder chương gốc. */
export type SourceMode = 'headings' | 'files';

/** Chapter splitting, price and pace settings of one story. */
export interface StorySettings {
  enableSplit: boolean;
  maxWords: number;
  minWords: number;
  roundUp: boolean;
  splitFromChapter: number;
  skipChapters: number;
  /** Whole chapters under 500 words are not posted and take no chapter number. */
  skipShortChapters: boolean;
  chapterPrice: number;
  vipFromChapter: number;
  vipMinWords: number;
  unlockTimer: UnlockTimer;
  initialBatch: number;
  perTurn: number;
  /** Two turns are at least this far apart. */
  turnGapMinutes: number;
  /** Hours in which turns are posted (Vietnam time), `"07:00-10:00,19:00-22:00"`; `''` is the whole day. See `schedule.ts`. */
  postWindows: string;
}

/** The caller (GET /api/me). */
export interface Me {
  id: number;
  name: string;
  email: string | null;
  role: 'uploader' | 'admin';
}

/** A TTC account of the caller (the cookie is never in here). */
export interface AccountView {
  username: string;
  displayName: string;
  status: 'ok' | 'needs_login';
  loggedInAt: number;
  expiresAt: number;
  /** Two stories of this account are posted at least this far apart (0: at once). */
  storyGapMinutes: number;
}

export type StoryStatus = 'running' | 'paused' | 'error' | 'caught_up';

/** A story put on the server (GET /api/stories). */
export interface StoryView {
  id: number;
  title: string;
  ttcBookId: number;
  account: string;
  accountStatus: AccountView['status'];
  status: StoryStatus;
  settings: StorySettings;
  /** The next turn, after the hours of the story and the stories of the account that go before it. */
  nextTurnAt: number | null;
  /** Too many stories: those before it push its turn out of these hours, to the next ones. */
  crowded: boolean;
  lastBoardPostAt: number | null;
  ttcLastChapter: number;
  originalsOnTtc: number;
  originalsTotal: number;
  partsTotal: number;
  partsStale: boolean;
  /** Originals left out for being too short, as of the last cut. */
  partsSkipped: number;
  lastError: string | null;
  failCount: number;
  /** First chapter the server will post again at its next turn; null or missing (an older server): none asked. */
  resyncFrom?: number | null;
  ownerName?: string;
}

/** A chapter as the server posts it to TTC, cut with the settings it has (GET /api/stories/:id/parts). */
export interface StoryPart {
  /** Chapter number on TTC. */
  index: number;
  title: string;
  wordCount: number;
}

/** An original the server leaves out for being too short (GET /api/stories/:id/skipped). */
export interface StorySkipped {
  originalNo: number;
  title: string;
  wordCount: number;
  /** TTC number of the chapter posted just before it (`skipChapters` when there is none). */
  after: number;
}

/** One post of the server to TTC (GET /api/history). */
export interface HistoryEntry {
  id: number;
  storyId: number;
  storyTitle: string;
  at: number;
  kind: 'resync' | 'initial' | 'turn';
  /** Chapter numbers on TTC. */
  from: number;
  to: number;
  ok: boolean;
  message: string | null;
}

/** What Rust rejects with: `{ status, code, message, details }`. */
export class BoardApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'BoardApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
