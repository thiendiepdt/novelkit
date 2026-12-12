import type { AppSettings } from '@/features/settings/types';
import type { TtcAccountInfo } from '../types';
import {
  alertsOf,
  loadBoardState,
  mirrorPatch,
  openIncidents,
  sharedFromApp,
  type BoardAlert,
  type BoardState,
  type SharedSettings,
} from './boardState';
import { describeBoardError, type BoardClient } from './client';
import { CookieSync } from './cookieSync';
import { BoardApiError, type AccountView, type StoryView } from './types';

export const BOARD_STORE_KEY = 'nk_ttc_board';
/** The server is asked again this long after the last answer. */
export const REFRESH_MS = 10 * 60_000;

const STORY_LOCK = 'Truyện đang nổi bảng qua server: bấm "Gỡ khỏi server" để đăng cách khác';
const BAD_LISTS = 'Server nổi bảng trả danh sách truyện không đọc được.';
const LISTS_CHANGING = 'Chưa cập nhật được danh sách truyện từ server: danh sách vừa thay đổi trong lúc hỏi.';

export interface BoardSnapshot {
  /** An API key is set. */
  configured: boolean;
  /** The last lists the server gave (maybe in an earlier run of the app). */
  stories: StoryView[];
  accounts: AccountView[];
  /** Why the last refresh failed. */
  error: string | null;
  /** It failed because the server refused the key. */
  keyRefused: boolean;
  /** Last successful refresh of this run, with the key set now. */
  refreshedAt: number | null;
  activity: { bookId: number; text: string } | null;
  alerts: BoardAlert[];
}

export interface BoardDeps {
  now(): number;
  load(): string | null;
  save(json: string): void;
  /** '' when none is set. */
  apiKey(): string;
  client: BoardClient;
  /** TTC accounts logged in on this machine. */
  localAccounts(): Promise<TtcAccountInfo[]>;
  settingsFor(bookId: number): AppSettings;
  writeBookSettings(bookId: number, patch: Partial<SharedSettings>): void;
  notify(title: string, body: string): void;
  /** setTimeout that returns its own cancel. */
  schedule(fn: () => void, ms: number): () => void;
}

/**
 * What this app knows about the update-board server: the stories it publishes (they must not
 * be uploaded from here as well, also while the server does not answer), the TTC accounts it
 * uses, and what needs the user's attention. Every `REFRESH_MS` it asks for the lists, gives
 * the server newer TTC cookies, then raises alerts.
 *
 * A plain store for `useSyncExternalStore`; the lists are saved on every change.
 */
export class BoardEngine {
  private state: BoardState;
  private error: string | null = null;
  private keyRefused = false;
  private refreshedAt: number | null = null;
  private alerts: BoardAlert[] = [];
  private snap: BoardSnapshot;
  private listeners = new Set<() => void>();
  private started = false;
  private cancelTimer: (() => void) | null = null;

  /** Goes up with every change of the lists: an answer asked for before the change is out of date. */
  private version = 0;
  /** The refresh at work, and whether someone called `refresh` since its last question. */
  private running: Promise<void> | null = null;
  private wanted = false;

  private deps: BoardDeps;
  private cookies: CookieSync;

  constructor(deps: BoardDeps) {
    this.deps = deps;
    this.cookies = new CookieSync({
      // Until a refresh succeeds with this key, the accounts may be those of another user (saved
      // in an earlier run, or before the key changed): no cookie goes out on their account.
      key: () => (this.started && this.refreshedAt !== null ? deps.apiKey() : ''),
      accounts: () => this.state.accounts,
      localAccounts: () => deps.localAccounts(),
      syncAccount: (key, username) => deps.client.syncAccount(key, username),
      accepted: (account) => this.setAccount(account),
    });
    this.state = loadBoardState(deps.load());
    this.snap = this.makeSnapshot();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snap;

  storyOf(bookId: number): StoryView | undefined {
    return this.state.stories.find((s) => s.ttcBookId === bookId);
  }

  /** Why this story must not be uploaded from this app; null when it may. */
  lockReason(bookId: number): string | null {
    return this.storyOf(bookId) ? STORY_LOCK : null;
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.scheduleRefresh(0);
  }

  stop() {
    this.started = false;
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  /**
   * Ask the server for the lists. When the promise resolves, either they are at least as recent
   * as this call, or `error` in the snapshot says why not; it never rejects. Calls made while a
   * refresh is at work are answered together by one more question after the current one.
   * Without a key, or once stopped (also meanwhile), nothing is asked and `error` is not set.
   */
  refresh(): Promise<void> {
    if (!this.started || !this.deps.apiKey()) return Promise.resolve();
    this.wanted = true;
    // With a key, `runRefreshes` awaits at least once before it clears `running`.
    this.running ??= this.runRefreshes();
    return this.running;
  }

  keyChanged() {
    // All that was about the old key. The stories stay: they are still published.
    this.error = null;
    this.keyRefused = false;
    this.refreshedAt = null;
    this.cookies.keyChanged();
    this.emit();
    void this.refresh();
  }

  /**
   * The TTC logins of this machine changed: a newer cookie goes to the server right away. Does
   * nothing before the first successful refresh, which syncs the cookies itself.
   */
  accountsChanged(): Promise<void> {
    return this.cookies.run();
  }

  /** Drop a story from this machine's copy, when the server cannot be asked to remove it. */
  forget(bookId: number) {
    if (this.deps.apiKey() && !this.keyRefused) return;
    if (!this.storyOf(bookId)) return;
    this.setLists(this.state.stories.filter((s) => s.ttcBookId !== bookId));
  }

  // ─── Refresh ─────────────────────────────────────────────

  private async runRefreshes() {
    this.cancelTimer?.();
    this.cancelTimer = null;
    // Questions left for those who called so far. An answer out of date is asked for once more,
    // not for as long as the lists keep changing.
    let left = 0;
    while (this.started && (this.wanted || left > 0)) {
      const key = this.deps.apiKey();
      if (!key) break;
      if (this.wanted) left = 2;
      this.wanted = false;
      left--;
      const outcome = await this.ask(key);
      if (outcome === 'answered') left = 0;
      else if (outcome === 'other-key') this.wanted = true;
      else if (left === 0 && !this.wanted) this.fail(new BoardApiError(0, 'stale', LISTS_CHANGING));
    }
    this.running = null;
    this.scheduleRefresh(REFRESH_MS);
  }

  /**
   * One question, up to the alerts. `answered`: the lists are in, or `error` is set (or the engine
   * was stopped). Otherwise the answer was dropped: `stale`, the lists changed while it was on its
   * way; `other-key`, it is about another user.
   */
  private async ask(key: string): Promise<'answered' | 'stale' | 'other-key'> {
    const version = this.version;
    try {
      const lists = await this.deps.client.overview(key);
      if (!this.started) return 'answered';
      if (this.deps.apiKey() !== key) return 'other-key';
      if (!Array.isArray(lists?.stories) || !Array.isArray(lists.accounts)) {
        throw new BoardApiError(0, 'bad_response', BAD_LISTS);
      }
      if (this.version !== version) return 'stale';
      this.error = null;
      this.keyRefused = false;
      this.setLists(lists.stories, lists.accounts);
      this.refreshedAt = this.deps.now();
      this.emit();

      await this.cookies.run();
      // A login made during that sync queued another: its cookie may settle an alert as well.
      await this.cookies.idle();
      if (!this.started) return 'answered';
      if (this.deps.apiKey() !== key) return 'other-key';
      this.raiseAlerts();
    } catch (e) {
      if (!this.started) return 'answered';
      if (this.deps.apiKey() !== key) return 'other-key';
      this.fail(e);
    }
    return 'answered';
  }

  private fail(e: unknown) {
    this.error = describeBoardError(e);
    this.keyRefused = e instanceof BoardApiError && e.status === 401;
    this.emit();
  }

  /** The server's answer about an account it has. */
  private setAccount(account: AccountView) {
    const { username, status } = account;
    this.setLists(
      this.state.stories.map((s) => (s.account === username ? { ...s, accountStatus: status } : s)),
      this.state.accounts.map((a) => (a.username === username ? account : a)),
    );
  }

  // ─── Alerts ──────────────────────────────────────────────

  /** After a successful refresh and its cookie sync: notify about what is new, forget what is over. */
  private raiseAlerts() {
    const { stories, accounts, alerted } = this.state;
    this.alerts = alertsOf(stories, accounts);
    const open = new Set(openIncidents(stories, accounts));
    const fresh = this.alerts.filter((a) => !alerted.includes(a.key));
    this.state = { ...this.state, alerted: [...alerted.filter((key) => open.has(key)), ...fresh.map((a) => a.key)] };
    this.save();
    for (const { title, body } of fresh) this.deps.notify(title, body);
  }

  // ─── Helpers ─────────────────────────────────────────────

  /**
   * The only way the lists change, whoever changes them. Together with the new lists:
   * - an answer of `overview` still on its way is dropped (`version`);
   * - the per-book settings take what the server changed. The stored `StoryView` is the base
   *   that tells an unsaved edit from an old value, so it must never be replaced elsewhere;
   * - what belongs to a story that is gone goes too: its pushed digest and its alert. New
   *   alerts wait for `raiseAlerts`.
   */
  private setLists(stories: StoryView[], accounts: AccountView[] = this.state.accounts) {
    const patches = stories.map((next) => {
      const bookId = next.ttcBookId;
      return { bookId, patch: mirrorPatch(this.storyOf(bookId), next, sharedFromApp(this.deps.settingsFor(bookId))) };
    });
    for (const { bookId, patch } of patches) {
      if (Object.keys(patch).length > 0) this.deps.writeBookSettings(bookId, patch);
    }

    const listed = new Set(stories.map((s) => String(s.ttcBookId)));
    const pushed = Object.fromEntries(Object.entries(this.state.pushed).filter(([bookId]) => listed.has(bookId)));
    this.version++;
    this.state = { ...this.state, stories, accounts, pushed };
    const holding = new Set(alertsOf(stories, accounts).map((a) => a.key));
    this.alerts = this.alerts.filter((a) => holding.has(a.key));
    this.save();
  }

  private scheduleRefresh(ms: number) {
    this.cancelTimer?.();
    this.cancelTimer = null;
    if (!this.started || !this.deps.apiKey()) return;
    this.cancelTimer = this.deps.schedule(() => {
      this.cancelTimer = null;
      void this.refresh();
    }, ms);
  }

  private save() {
    this.deps.save(JSON.stringify(this.state));
    this.emit();
  }

  private emit() {
    this.snap = this.makeSnapshot();
    this.listeners.forEach((l) => l());
  }

  private makeSnapshot(): BoardSnapshot {
    return {
      configured: this.deps.apiKey() !== '',
      stories: this.state.stories,
      accounts: this.state.accounts,
      error: this.error,
      keyRefused: this.keyRefused,
      refreshedAt: this.refreshedAt,
      activity: null,
      alerts: this.alerts,
    };
  }
}
