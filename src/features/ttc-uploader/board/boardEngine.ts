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
import { BoardApiError, type AccountView, type StoryView } from './types';

export const BOARD_STORE_KEY = 'nk_ttc_board';
/** The server is asked again this long after the last answer. */
export const REFRESH_MS = 10 * 60_000;

const STORY_LOCK = 'Truyện đang nổi bảng qua server: bấm "Gỡ khỏi server" để đăng cách khác';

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
  /** Last successful refresh of this run. */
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

/** Whether the server should get this machine's cookie of an account it already has. */
function wantsCookie(server: AccountView, local: TtcAccountInfo): boolean {
  // TTC refused this one already: it can repair nothing.
  if (local.needsLogin) return false;
  return server.status === 'needs_login' || (local.loggedInAt !== null && local.loggedInAt > server.loggedInAt);
}

/**
 * The server judged the cookie and said no. Not a lost or unreadable reply, nor a server in
 * trouble (5xx), nor a refused key (401): then nobody looked at the cookie.
 */
const isRefusal = (e: unknown) =>
  e instanceof BoardApiError &&
  e.status >= 400 &&
  e.status < 500 &&
  e.status !== 401 &&
  e.code !== 'network' &&
  e.code !== 'bad_response';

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
  /** The refresh at work, and whether it was asked for again meanwhile. */
  private running: Promise<void> | null = null;
  private again = false;
  /** The key changed and its lists did not come yet: those we have may be another user's. */
  private listsOfOldKey = false;

  /** Cookie syncs run one after the other. */
  private syncing: Promise<void> = Promise.resolve();
  /** Logins (username and moment) the server accepted or refused in this run of the app. */
  private attempts = new Set<string>();

  private deps: BoardDeps;

  constructor(deps: BoardDeps) {
    this.deps = deps;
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
   * Ask the server for the lists. Never rejects: a failure is `error` in the snapshot. A call
   * while another refresh is at work queues one more after it, whatever the number of calls, so
   * the lists are always at least as recent as the call when the promise resolves.
   */
  refresh(): Promise<void> {
    if (!this.started || !this.deps.apiKey()) return Promise.resolve();
    this.again = true;
    // With a key, `runRefreshes` awaits at least once before it clears `running`.
    this.running ??= this.runRefreshes();
    return this.running;
  }

  keyChanged() {
    // The last failure was about the old key. The stories stay: they are still published.
    this.error = null;
    this.keyRefused = false;
    this.listsOfOldKey = true;
    this.emit();
    void this.refresh();
  }

  /** The TTC logins of this machine changed: a newer cookie goes to the server right away. */
  accountsChanged(): Promise<void> {
    return this.syncCookies();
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
    let askedAgain = false;
    while (this.again && this.started) {
      this.again = false;
      const key = this.deps.apiKey();
      if (!key) break;
      const outcome = await this.ask(key);
      if (outcome === 'other-key') this.again = true;
      // Once: a list that keeps changing is asked for again at the next refresh.
      if (outcome === 'stale' && !askedAgain) {
        askedAgain = true;
        this.again = true;
      }
    }
    this.running = null;
    this.scheduleRefresh(REFRESH_MS);
  }

  private async ask(key: string): Promise<'done' | 'stale' | 'other-key'> {
    const version = this.version;
    try {
      const { stories, accounts } = await this.deps.client.overview(key);
      if (!this.started) return 'done';
      // The answer is about another user.
      if (this.deps.apiKey() !== key) return 'other-key';
      this.error = null;
      this.keyRefused = false;
      if (this.version !== version) {
        this.emit();
        return 'stale';
      }
      this.setLists(stories, accounts);
      this.refreshedAt = this.deps.now();
      this.listsOfOldKey = false;
      this.emit();

      await this.syncCookies();
      if (!this.started) return 'done';
      if (this.deps.apiKey() !== key) return 'other-key';
      this.raiseAlerts();
    } catch (e) {
      if (!this.started) return 'done';
      if (this.deps.apiKey() !== key) return 'other-key';
      this.error = describeBoardError(e);
      this.keyRefused = e instanceof BoardApiError && e.status === 401;
      this.emit();
    }
    return 'done';
  }

  // ─── TTC cookies ─────────────────────────────────────────

  /** One sync at a time, so two never push the same cookie; resolves when this one is done. */
  private syncCookies(): Promise<void> {
    this.syncing = this.syncing
      .then(() => this.syncOnce())
      .catch((e) => console.error('TTC cookie sync failed:', e));
    return this.syncing;
  }

  private async syncOnce() {
    const key = this.deps.apiKey();
    if (!this.started || !key || this.listsOfOldKey || this.state.accounts.length === 0) return;
    const logins = await this.deps.localAccounts();
    for (const { username } of this.state.accounts) {
      if (!this.started || this.deps.apiKey() !== key) return;
      const login = logins.find((a) => a.username === username);
      // Looked up again: a refresh may have come in while another account was synced.
      const known = this.state.accounts.find((a) => a.username === username);
      if (!login || !known || !wantsCookie(known, login)) continue;
      const attempt = JSON.stringify([username, login.loggedInAt]);
      if (this.attempts.has(attempt)) continue;

      let accepted: AccountView | null = null;
      try {
        // Rust reads the cookie itself; it never comes through here.
        accepted = await this.deps.client.syncAccount(key, username);
      } catch (e) {
        if (!isRefusal(e)) continue;
      }
      if (this.deps.apiKey() !== key) return;
      this.attempts.add(attempt);
      if (accepted && this.started) this.setAccount(accepted);
    }
  }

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
