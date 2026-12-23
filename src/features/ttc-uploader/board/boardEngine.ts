import type { TtcAccountInfo } from '../types';
import type { FolderManifest } from '../utils/originals';
import {
  SHARED_FIELDS,
  SPLIT_FIELDS,
  alertsOf,
  completeAccount,
  completeStory,
  diffSettings,
  loadBoardState,
  mirrorPatch,
  openIncidents,
  pickSettings,
  sharedFromApp,
  type BoardAlert,
  type BoardState,
  type Pace,
  type SharedSettings,
} from './boardState';
import { describeBoardError, isRefusal, type BoardClient, type CreateStoryInput, type PushProgress } from './client';
import { CookieSync } from './cookieSync';
import { agreementOf, checkFolder, readFolder, type FolderCheck, type FolderDeps } from './folderCheck';
import { BoardApiError, type AccountView, type HistoryEntry, type StoryPart, type StorySettings, type StorySkipped, type StoryView } from './types';

export const BOARD_STORE_KEY = 'nk_ttc_board';
/** The server is asked again this long after the last answer. */
export const REFRESH_MS = 10 * 60_000;

const STORY_LOCK = 'Truyện đang nổi bảng qua server: bấm "Gỡ khỏi server" để đăng cách khác';
const LAUNCH_LOCK = 'Đang đưa truyện lên server nổi bảng: đợi xong rồi mới đăng cách khác được';
const MAYBE_LOCK = 'Truyện có thể đã ở trên server nổi bảng: đợi server trả lời rồi mới đăng cách khác được';
const CHANGED = 'Folder, cài đặt hay số chương trên server vừa thay đổi, hãy kiểm tra lại';
const NO_KEY = 'Chưa có API key của server nổi bảng: nhập ở Cài đặt → Server nổi bảng.';
const KEY_CHANGED = 'API key vừa đổi nên thao tác đã dừng: hãy xem lại danh sách truyện trên server.';
const NOT_THERE = 'Truyện này không có trên server nổi bảng.';
const OTHER_STORY = 'Truyện đã có trên server với cách chia hay số chương khác lúc kiểm tra: hãy kiểm tra lại rồi đẩy chương.';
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
  /** The step of the command at work. */
  activity: { bookId: number; text: string } | null;
  /** Books with a command that waits or is at work, from the call to its end. */
  busyBooks: number[];
  alerts: BoardAlert[];
}

export interface LaunchInput extends Pace {
  bookId: number;
  title: string;
  account: string;
  /** From the `check` the user agreed to. */
  digest: string;
}

export interface BoardDeps extends FolderDeps {
  now(): number;
  load(): string | null;
  save(json: string): void;
  /** '' when none is set. */
  apiKey(): string;
  client: BoardClient;
  /** TTC accounts logged in on this machine. */
  localAccounts(): Promise<TtcAccountInfo[]>;
  /** The settings of the book itself say `skipShortChapters`, on or off; `settingsFor` would give the default. */
  hasOwnSkipShort(bookId: number): boolean;
  writeBookSettings(bookId: number, patch: Partial<SharedSettings>): void;
  notify(title: string, body: string): void;
  /** setTimeout that returns its own cancel. */
  schedule(fn: () => void, ms: number): () => void;
}

/**
 * What this app knows about the update-board server: the stories it publishes (they must not
 * be uploaded from here as well, also while the server does not answer), the TTC accounts it
 * uses, and what needs the user's attention. Every `REFRESH_MS` it asks for the lists, gives
 * the server newer TTC cookies, then raises alerts. Its commands change a story on the server.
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

  /** Settles with the last command asked for; never rejects. */
  private commands: Promise<unknown> = Promise.resolve();
  private activity: BoardSnapshot['activity'] = null;
  /** Book id of each command that did not end yet. */
  private unfinished: number[] = [];
  /** Book ids of the launches that did not end yet, those still waiting included. */
  private launching: number[] = [];
  /** The story whose folder is on its way. */
  private pushing: StoryView | null = null;
  /** The settings on their way. */
  private saving: { bookId: number; changes: Partial<StorySettings> } | null = null;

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
    if (this.launching.includes(bookId)) return LAUNCH_LOCK;
    if (this.storyOf(bookId)) return STORY_LOCK;
    return this.state.maybeOnServer.includes(bookId) ? MAYBE_LOCK : null;
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.giveSkipShort();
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
    // Without a key nobody is asked whether they still hold. What was notified stays known
    // (`alerted`), so the same incidents are not notified again when the key is back.
    if (!this.deps.apiKey()) this.alerts = [];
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

  /**
   * Drop a story from this machine's copy, when the server cannot be asked to remove it, or
   * whether it has it.
   */
  forget(bookId: number) {
    if (this.deps.apiKey() && !this.keyRefused) return;
    this.settle(bookId);
    this.setLists(this.state.stories.filter((s) => s.ttcBookId !== bookId));
  }

  /**
   * The chapters of a story as the server cuts and posts them. Changes nothing, so it waits for no
   * command; rejects like one.
   */
  async parts(bookId: number): Promise<StoryPart[]> {
    const { id } = this.storyOnServer(bookId);
    const key = this.keyInUse();
    return this.send(key, (client) => client.storyParts(key, id));
  }

  /** The originals the server leaves out (null: too old to tell). Like `parts`, changes nothing and waits for no command. */
  async skipped(bookId: number): Promise<StorySkipped[] | null> {
    const { id } = this.storyOnServer(bookId);
    const key = this.keyInUse();
    return this.send(key, (client) => client.storySkipped(key, id));
  }

  /** The latest posts of the server, all stories together, newest first. Waits for no command either. */
  async history(): Promise<HistoryEntry[]> {
    const key = this.keyInUse();
    return this.send(key, (client) => client.history(key));
  }

  /**
   * Minutes between the posts of two stories of a TTC account. Changes no story, so it waits for no
   * command; the hours of their next turns come with the lists asked for after it.
   */
  async setStoryGap(username: string, minutes: number): Promise<void> {
    const key = this.keyInUse();
    this.setAccount(await this.send(key, (client) => client.setStoryGap(key, username, minutes)));
    await this.refresh();
  }

  // ─── Commands ────────────────────────────────────────────
  // They run one after another and reject with the original error, for `describeBoardError`. An
  // answer is written only while the key is still the one the command was given with.

  /** What a push of the story's folder would do, to ask the user first. Sends nothing. */
  async check(bookId: number, account: string): Promise<FolderCheck> {
    await this.currentLists();
    return checkFolder(this.deps, { bookId, account, story: this.storyOf(bookId), pushed: this.state.pushed[bookId] });
  }

  /**
   * Put a story on the server, with this machine's settings, and push its folder. It is locked
   * from now on, and stays so once the server has it or may have it, whatever fails then.
   */
  launch({ bookId, title, account, digest, ...pace }: LaunchInput): Promise<void> {
    // Read now: these are what the folder was checked with, and its turn may come much later.
    const settings = { ...sharedFromApp(this.deps.settingsFor(bookId)), ...pace };
    this.launching.push(bookId);
    this.emit();
    return this.command(bookId, 'Đang đọc folder', async (key) => {
      const folder = await this.agreedFolder(key, bookId, digest, settings);
      await this.giveCookie(key, bookId, account);
      const input = { account, ttcBookId: bookId, title, settings };
      await this.pushFolder(key, await this.createStory(key, input, folder.originals.length), folder);
    }).finally(() => {
      this.launching.splice(this.launching.indexOf(bookId), 1);
      this.emit();
    });
  }

  /**
   * Give the server the folder the user agreed to (`digest` of `check`). `sent` counts the texts
   * it lacked, `total` the chapters of the folder.
   */
  push(bookId: number, digest: string): Promise<{ sent: number; total: number }> {
    return this.command(bookId, 'Đang đọc folder', async (key) => {
      const folder = await this.agreedFolder(key, bookId, digest);
      return this.pushFolder(key, this.storyOnServer(bookId), folder);
    });
  }

  /** Progress of the push at work, from `PUSH_PROGRESS_EVENT`. */
  pushProgress({ storyId, sent, total }: PushProgress) {
    if (this.pushing?.id !== storyId) return;
    this.setActivity({ bookId: this.pushing.ttcBookId, text: `Đang đẩy chương ${sent}/${total}` });
  }

  /** Send the settings that were edited on this machine, and the pace. Nothing else ever does. */
  saveSettings(bookId: number, pace: Partial<Pace> = {}): Promise<void> {
    // Read now, for the same reason as in `launch`: the next edit may be half typed by then.
    const local = { ...sharedFromApp(this.deps.settingsFor(bookId)), ...pace };
    const seen = this.storyOf(bookId);
    const edits = seen ? diffSettings(seen.settings, local) : local;
    return this.command(bookId, 'Đang lưu cài đặt', async (key) => {
      const { id, settings } = this.storyOnServer(bookId);
      const changes = diffSettings(settings, edits);
      if (Object.keys(changes).length === 0) return;
      this.saving = { bookId, changes };
      try {
        this.setStory(await this.send(key, (client) => client.updateSettings(key, id, changes)));
      } finally {
        this.saving = null;
      }
    });
  }

  /** Put the server's values back over the edits of this machine. */
  undoSettings(bookId: number) {
    const story = this.storyOf(bookId);
    if (story) this.takeSettings(story);
  }

  pause(bookId: number): Promise<void> {
    return this.act(bookId, 'Đang tạm dừng', 'pause');
  }

  resume(bookId: number): Promise<void> {
    return this.act(bookId, 'Đang chạy lại', 'resume');
  }

  /** Have the server post the chapters on TTC again, from chapter `from` to the last one there. */
  requestResync(bookId: number, from: number): Promise<void> {
    return this.resync(bookId, 'Đang gửi yêu cầu đăng lại', from);
  }

  /** Take a request for a repost back. */
  cancelResync(bookId: number): Promise<void> {
    return this.resync(bookId, 'Đang huỷ yêu cầu đăng lại', null);
  }

  /**
   * Take a story off the server; its chapters on TTC stay. Edits that were not saved are undone
   * (`setLists`).
   */
  remove(bookId: number): Promise<void> {
    return this.command(bookId, 'Đang gỡ khỏi server', async (key) => {
      const { id } = this.storyOnServer(bookId);
      try {
        await this.send(key, (client) => client.removeStory(key, id));
      } catch (e) {
        if (!isRefusal(e) || e.code !== 'not_found') throw e;
        // Removed elsewhere, or (with a list from before the key changed) another user's: ask which.
        await this.refresh();
        if (this.storyOf(bookId)) throw e;
        return;
      }
      this.setLists(this.state.stories.filter((s) => s.id !== id));
    });
  }

  /**
   * App 1.11 saved `skipShortChapters` with the stories of the server, but did not know it and never
   * wrote it to the settings of their books. A book without a value of its own takes the saved one,
   * like every field of a story seen for the first time (`mirrorPatch`): else the default would
   * look like an edit of this machine. Before the lists are asked for, and only once: a book without
   * a value later on is one whose settings the user cleared.
   */
  private giveSkipShort() {
    if (this.state.skipShortGiven) return;
    this.state = { ...this.state, skipShortGiven: true };
    const { stories } = this.state;
    if (stories.length === 0) return; // Saved with the first lists.
    for (const { ttcBookId, settings } of stories) {
      if (!this.deps.hasOwnSkipShort(ttcBookId)) {
        this.deps.writeBookSettings(ttcBookId, pickSettings(settings, ['skipShortChapters']));
      }
    }
    // Not left to the next lists: the server may not answer in this run.
    this.save();
  }

  private takeSettings({ ttcBookId, settings }: StoryView) {
    this.deps.writeBookSettings(ttcBookId, pickSettings(settings, SHARED_FIELDS));
  }

  private act(bookId: number, text: string, action: 'pause' | 'resume'): Promise<void> {
    return this.command(bookId, text, async (key) => {
      const { id } = this.storyOnServer(bookId);
      this.setStory(await this.send(key, (client) => client.storyAction(key, id, action)));
    });
  }

  private resync(bookId: number, text: string, from: number | null): Promise<void> {
    return this.command(bookId, text, async (key) => {
      const { id } = this.storyOnServer(bookId);
      this.setStory(await this.send(key, (client) => client.storyResync(key, id, from)));
    });
  }

  /** Queue a command after those asked for before it, whether they fail or not. */
  private command<T>(bookId: number, text: string, work: (key: string) => Promise<T>): Promise<T> {
    const key = this.deps.apiKey();
    if (!key) return Promise.reject(new BoardApiError(0, 'no_key', NO_KEY));
    this.unfinished.push(bookId);
    this.emit();
    const done = this.commands.then(async () => {
      try {
        this.assertKey(key);
        this.setActivity({ bookId, text });
        return await work(key);
      } finally {
        this.unfinished.splice(this.unfinished.indexOf(bookId), 1);
        this.setActivity(null);
      }
    });
    this.commands = done.catch(() => {});
    return done;
  }

  /** One request of a command: not made, and its answer not used, once the key is another. */
  private async send<T>(key: string, request: (client: BoardClient) => Promise<T>): Promise<T> {
    this.assertKey(key);
    const answer = await request(this.deps.client);
    this.assertKey(key);
    return answer;
  }

  private keyInUse(): string {
    const key = this.deps.apiKey();
    if (!key) throw new BoardApiError(0, 'no_key', NO_KEY);
    return key;
  }

  private assertKey(key: string) {
    if (this.deps.apiKey() !== key) throw new BoardApiError(0, 'key_changed', KEY_CHANGED);
  }

  private storyOnServer(bookId: number): StoryView {
    const story = this.storyOf(bookId);
    if (!story) throw new BoardApiError(0, 'not_on_server', NOT_THERE);
    return story;
  }

  /**
   * Read the folder again, and make sure that what the user agreed to still holds.
   *
   * @param settings - those a new story will get; a story on the server is cut with its own
   */
  private async agreedFolder(key: string, bookId: number, digest: string, settings?: StorySettings) {
    await this.currentLists();
    const folder = await readFolder(this.deps, bookId);
    this.assertKey(key);
    const split = settings ?? this.storyOnServer(bookId).settings;
    if (agreementOf(folder.digest, split, this.storyOf(bookId)) !== digest) {
      throw new BoardApiError(0, 'check_again', CHANGED);
    }
    return folder;
  }

  /** The server takes a story only of an account whose cookie works. */
  private async giveCookie(key: string, bookId: number, username: string) {
    // A sync at work may be bringing this very cookie.
    await this.cookies.idle();
    const known = this.state.accounts.find((a) => a.username === username);
    // Without a list for this key, the account may be one that another user's server had.
    if (known?.status === 'ok' && this.refreshedAt !== null) return;
    this.setActivity({ bookId, text: 'Đang gửi cookie TTC' });
    this.setAccount(await this.send(key, (client) => client.syncAccount(key, username)));
  }

  /** @param originals - chapters of the folder that will be pushed to it */
  private async createStory(key: string, input: CreateStoryInput, originals: number): Promise<StoryView> {
    const bookId = input.ttcBookId;
    this.setActivity({ bookId, text: 'Đang đưa truyện lên server' });
    // Not left to `send`: what fails from here on was sent.
    this.assertKey(key);
    let story: StoryView | undefined;
    try {
      story = await this.send(key, (client) => client.createStory(key, input));
    } catch (e) {
      // Put there from another machine, or by a launch whose answer was lost.
      const exists = isRefusal(e) && e.code === 'story_exists';
      if (isRefusal(e) && !exists) throw e;
      // It was sent, so the server has the story or may have it: only the lists can tell.
      await this.askAbout(bookId);
      story = this.storyOf(bookId);
      if (!exists || !story || this.state.maybeOnServer.includes(bookId)) throw e;
      // The user agreed to a comparison made without it: that holds only if it is cut in the same
      // way and loses no chapter.
      const cutOtherwise = diffSettings(story.settings, pickSettings(input.settings, SPLIT_FIELDS));
      if (Object.keys(cutOtherwise).length > 0 || originals < story.originalsTotal) {
        throw new BoardApiError(0, 'other_story', OTHER_STORY);
      }
      return story;
    }
    this.settle(bookId);
    this.setLists([...this.state.stories.filter((s) => s.ttcBookId !== bookId), story]);
    return story;
  }

  /**
   * Ask for the lists because the server may have this story. Until an answer comes, from this
   * or a later refresh, it is in `maybeOnServer`.
   */
  private async askAbout(bookId: number) {
    this.settle(bookId);
    this.state = { ...this.state, maybeOnServer: [...this.state.maybeOnServer, bookId] };
    // An answer on its way was asked for before the story was sent: it does not count.
    this.version++;
    this.save();
    await this.refresh();
  }

  /** It is known whether the server has this story. */
  private settle(bookId: number) {
    this.state = { ...this.state, maybeOnServer: this.state.maybeOnServer.filter((id) => id !== bookId) };
  }

  private async pushFolder(key: string, story: StoryView, folder: FolderManifest) {
    const { id, ttcBookId: bookId } = story;
    // Without numbers until the first event: only the server knows how many texts it lacks.
    this.setActivity({ bookId, text: 'Đang đẩy chương' });
    this.pushing = story;
    try {
      const answer = await this.send(key, (client) => {
        // Until the answer comes nobody knows which folder the server has.
        this.setPushed(bookId, undefined);
        this.save();
        return client.push(key, id, folder.sourceMode, folder.originals);
      });
      this.setPushed(bookId, folder.digest);
      this.setStory(answer.story);
      return { sent: answer.sent, total: answer.total };
    } finally {
      this.pushing = null;
    }
  }

  private setPushed(bookId: number, digest: string | undefined) {
    const pushed = { ...this.state.pushed };
    if (digest === undefined) delete pushed[bookId];
    else pushed[bookId] = digest;
    this.state = { ...this.state, pushed };
  }

  // ─── Refresh ─────────────────────────────────────────────

  /**
   * Wait for the lists when they are those of an earlier run or of another key, or when newer
   * ones are on their way. When the server does not answer, the last known ones have to do.
   */
  private async currentLists() {
    await (this.running ?? (this.refreshedAt === null ? this.refresh() : null));
  }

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
      // Only now: lists that could not be taken tell nothing about these stories.
      if (this.state.maybeOnServer.length > 0) {
        this.state = { ...this.state, maybeOnServer: [] };
        this.save();
      }
      this.refreshedAt = this.deps.now();
      this.emit();

      await this.cookies.run();
      // A login made during that sync queued another: its cookie may settle an alert as well.
      await this.cookies.idle();
      if (!this.started) return 'answered';
      // Also when the same key was cleared and given again: the cookies went unsynced meanwhile.
      if (this.deps.apiKey() !== key || this.refreshedAt === null) return 'other-key';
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

  /** The server's answer about an account, new to it or not. */
  private setAccount(account: AccountView) {
    const { username, status } = account;
    const { stories, accounts } = this.state;
    this.setLists(
      stories.map((s) => (s.account === username ? { ...s, accountStatus: status } : s)),
      accounts.some((a) => a.username === username)
        ? accounts.map((a) => (a.username === username ? account : a))
        : [...accounts, account],
    );
  }

  /** The server's answer about a story it has. */
  private setStory(story: StoryView) {
    this.setLists(this.state.stories.map((s) => (s.id === story.id ? story : s)));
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
   * - a story that is gone leaves the server's values in them, over edits that were not saved: a
   *   normal upload must cut the folder like the chapters that are on TTC;
   * - what belongs to a story that is gone goes too: its pushed digest and its alert. New
   *   alerts wait for `raiseAlerts`.
   */
  private setLists(nextStories: StoryView[], nextAccounts: AccountView[] = this.state.accounts) {
    const stories = nextStories.map(completeStory);
    const accounts = nextAccounts.map(completeAccount);
    const patches = stories.map((next) => {
      const bookId = next.ttcBookId;
      const sent = this.saving?.bookId === bookId ? this.saving.changes : {};
      const local = sharedFromApp(this.deps.settingsFor(bookId));
      return { bookId, patch: mirrorPatch(this.storyOf(bookId), next, local, sent) };
    });
    for (const { bookId, patch } of patches) {
      if (Object.keys(patch).length > 0) this.deps.writeBookSettings(bookId, patch);
    }

    const listed = new Set(stories.map((s) => s.ttcBookId));
    for (const story of this.state.stories) if (!listed.has(story.ttcBookId)) this.takeSettings(story);
    const pushed = Object.fromEntries(Object.entries(this.state.pushed).filter(([bookId]) => listed.has(Number(bookId))));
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

  private setActivity(activity: BoardSnapshot['activity']) {
    this.activity = activity;
    this.emit();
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
      activity: this.activity,
      busyBooks: [...new Set(this.unfinished)],
      alerts: this.alerts,
    };
  }
}
