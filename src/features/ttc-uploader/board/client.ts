import { BoardApiError } from './types';
import type { AccountView, HistoryEntry, Me, SourceMode, StoryPart, StorySettings, StorySkipped, StoryView } from './types';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Rust rejects with `{ status, code, message, details }`; anything else is a bare failure. */
function toApiError(e: unknown): BoardApiError {
  if (e instanceof BoardApiError) return e;
  if (isRecord(e) && typeof e.message === 'string') {
    return new BoardApiError(
      typeof e.status === 'number' ? e.status : 0,
      typeof e.code === 'string' ? e.code : 'unknown',
      e.message,
      e.details,
    );
  }
  return new BoardApiError(0, 'unknown', e instanceof Error ? e.message : typeof e === 'string' ? e : 'Lỗi không rõ.');
}

/**
 * The server read the request and said no, so it changed nothing. Not a lost or unreadable
 * reply, nor a server in trouble (5xx): those prove nothing.
 */
export const isRefusal = (e: unknown): e is BoardApiError =>
  e instanceof BoardApiError &&
  e.status >= 400 &&
  e.status < 500 &&
  e.code !== 'network' &&
  e.code !== 'bad_response';

/**
 * An older server has no such endpoint: its "no such route" is not about the story. The server's router answers
 * 404 not_found 'Không tìm thấy endpoint' (ttc-uploader worker/api/router.ts, the answer when no route matches); the
 * /endpoint/ match relies on that wording.
 */
const isMissingEndpoint = (e: unknown) =>
  e instanceof BoardApiError &&
  e.status === 404 &&
  (e.code === 'bad_response' || (e.code === 'not_found' && /endpoint/i.test(e.message)));

async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
  try {
    // Loaded on demand: the web build has no Tauri runtime to import.
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<T>(command, args);
  } catch (e) {
    throw toApiError(e);
  }
}

const RESYNC_UNSUPPORTED = 'Server chưa hỗ trợ đăng lại từ chương: nhờ người quản lý server cập nhật.';

/** One original chapter sent to the server. */
export interface OriginalInput {
  splitOrdinal: number;
  title: string;
  content: string;
}

/** Body of POST /api/stories. */
export interface CreateStoryInput {
  account: string;
  ttcBookId: number;
  title: string;
  settings: StorySettings;
}

/** Event of a push at work, after each batch of texts. */
export const PUSH_PROGRESS_EVENT = 'board://push-progress';

export interface PushProgress {
  storyId: number;
  sent: number;
  /** Texts the server lacked when the push began: not the number of chapters. */
  total: number;
}

/** Calls to the update-board server, through the Rust commands. The key is always the first argument. */
export const boardClient = {
  me: (apiKey: string) => call<Me>('board_me', { apiKey }),
  overview: (apiKey: string) => call<{ stories: StoryView[]; accounts: AccountView[] }>('board_overview', { apiKey }),
  storyParts: (apiKey: string, storyId: number) => call<StoryPart[]>('board_story_parts', { apiKey, storyId }),
  /** The originals the server leaves out for being too short; null: the server is too old to tell. */
  storySkipped: async (apiKey: string, storyId: number): Promise<StorySkipped[] | null> => {
    try {
      return await call<StorySkipped[]>('board_story_skipped', { apiKey, storyId });
    } catch (e) {
      if (isMissingEndpoint(e)) return null;
      throw e;
    }
  },
  /** The latest posts of all the stories, newest first. */
  history: (apiKey: string) => call<HistoryEntry[]>('board_history', { apiKey }),
  syncAccount: (apiKey: string, username: string) => call<AccountView>('board_sync_account', { apiKey, username }),
  /** Minutes between the posts of two stories of one TTC account. */
  setStoryGap: (apiKey: string, username: string, storyGapMinutes: number) =>
    call<AccountView>('board_set_story_gap', { apiKey, username, storyGapMinutes }),
  createStory: (apiKey: string, input: CreateStoryInput) => call<StoryView>('board_create_story', { apiKey, input }),
  /** Fields left out keep their value on the server. */
  updateSettings: (apiKey: string, storyId: number, settings: Partial<StorySettings>) =>
    call<StoryView>('board_update_settings', { apiKey, storyId, settings }),
  storyAction: (apiKey: string, storyId: number, action: 'pause' | 'resume') =>
    call<StoryView>('board_story_action', { apiKey, storyId, action }),
  /** Ask the server to post the chapters on TTC again from chapter `from`; null takes the request back. */
  storyResync: async (apiKey: string, storyId: number, from: number | null): Promise<StoryView> => {
    try {
      return await call<StoryView>('board_story_resync', { apiKey, storyId, from });
    } catch (e) {
      if (isMissingEndpoint(e)) {
        throw new BoardApiError(404, 'resync_unsupported', RESYNC_UNSUPPORTED);
      }
      throw e;
    }
  },
  removeStory: (apiKey: string, storyId: number) => call<{ deleted: boolean }>('board_remove_story', { apiKey, storyId }),
  push: (apiKey: string, storyId: number, sourceMode: SourceMode, originals: OriginalInput[]) =>
    call<{ story: StoryView; sent: number; total: number }>('board_push', { apiKey, storyId, sourceMode, originals }),
};

export type BoardClient = typeof boardClient;

/** Names of the settings, as the toolbar shows them. */
export const FIELD_LABELS: Record<keyof StorySettings, string> = {
  enableSplit: 'Tự động chia',
  maxWords: 'Max',
  minWords: 'Min',
  roundUp: 'Round Up',
  splitFromChapter: 'Từ chương',
  skipChapters: 'Bỏ qua',
  skipShortChapters: 'Bỏ chương dưới 500 chữ',
  chapterPrice: 'VIP',
  vipFromChapter: 'VIP từ chương',
  vipMinWords: 'VIP tối thiểu',
  unlockTimer: 'Mở khóa',
  initialBatch: 'Đợt đầu',
  perTurn: 'Mỗi lượt',
  turnGapMinutes: 'Cách nhau',
  postWindows: 'Khung giờ',
};

/** A failure in words the user can act on. */
export function describeBoardError(e: unknown): string {
  const err = toApiError(e);
  if (err.status === 401) {
    return 'Server không nhận API key này (sai hoặc đã bị thu hồi). Kiểm tra ở Cài đặt → Server nổi bảng.';
  }
  const field = err.code === 'invalid_settings' && isRecord(err.details) ? err.details.field : undefined;
  const label = typeof field === 'string' ? (FIELD_LABELS as Record<string, string | undefined>)[field] : undefined;
  if (typeof field === 'string' && label) {
    // The server's message starts with the raw field name: swap it for the toolbar label.
    const rest = err.message.startsWith(field) ? err.message.slice(field.length).trimStart() : err.message;
    return `${label}: ${rest}`;
  }
  return err.message;
}
