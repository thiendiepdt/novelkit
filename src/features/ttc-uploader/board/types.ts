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
  chapterPrice: number;
  vipFromChapter: number;
  vipMinWords: number;
  unlockTimer: UnlockTimer;
  initialBatch: number;
  perTurn: number;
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
  nextTurnAt: number | null;
  lastBoardPostAt: number | null;
  ttcLastChapter: number;
  originalsOnTtc: number;
  originalsTotal: number;
  partsTotal: number;
  partsStale: boolean;
  lastError: string | null;
  failCount: number;
  ownerName?: string;
}

/** A chapter as the server posts it to TTC, cut with the settings it has (GET /api/stories/:id/parts). */
export interface StoryPart {
  /** Chapter number on TTC. */
  index: number;
  title: string;
  wordCount: number;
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
