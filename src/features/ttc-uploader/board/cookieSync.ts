import type { TtcAccountInfo } from '../types';
import type { BoardClient } from './client';
import { BoardApiError, type AccountView } from './types';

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

export interface CookieSyncDeps {
  /** The key to sync with; '' while the accounts known are not (or not surely) those of the key. */
  key(): string;
  /** The accounts the server has. */
  accounts(): AccountView[];
  /** TTC accounts logged in on this machine. */
  localAccounts(): Promise<TtcAccountInfo[]>;
  syncAccount: BoardClient['syncAccount'];
  /** The server took a cookie; `account` is its answer. */
  accepted(account: AccountView): void;
}

/**
 * Gives the server the TTC cookies of this machine that are newer than its own, for the
 * accounts it already has. Only usernames pass through here: Rust reads the cookie itself.
 */
export class CookieSync {
  private deps: CookieSyncDeps;
  /** Syncs run one after the other, so two never push the same cookie. */
  private queue: Promise<void> = Promise.resolve();
  /** Logins (username and moment) the server accepted or refused: each is offered once. */
  private attempts = new Set<string>();

  constructor(deps: CookieSyncDeps) {
    this.deps = deps;
  }

  /** Queue a sync; resolves when it is done. Never rejects. */
  run(): Promise<void> {
    this.queue = this.queue
      .then(() => this.syncOnce())
      .catch((e) => console.error('TTC cookie sync failed:', e));
    return this.queue;
  }

  /** Resolves when no sync is at work or queued, those queued meanwhile included. */
  async idle(): Promise<void> {
    let last;
    do {
      last = this.queue;
      await last;
    } while (last !== this.queue);
  }

  /**
   * The key changed. A new key is a new owner: no cookie was ever offered under it, so what the
   * old one's attempts gave does not count, the one still on its way included.
   */
  keyChanged() {
    this.attempts = new Set();
  }

  private async syncOnce() {
    const key = this.deps.key();
    const attempts = this.attempts;
    const current = () => this.deps.key() === key && this.attempts === attempts;
    if (!key || this.deps.accounts().length === 0) return;

    const logins = await this.deps.localAccounts();
    for (const { username } of this.deps.accounts()) {
      if (!current()) return;
      const login = logins.find((a) => a.username === username);
      // Looked up again: a refresh may have come in while another account was synced.
      const known = this.deps.accounts().find((a) => a.username === username);
      if (!login || !known || !wantsCookie(known, login)) continue;
      const attempt = JSON.stringify([username, login.loggedInAt]);
      if (attempts.has(attempt)) continue;

      let account: AccountView | null = null;
      try {
        account = await this.deps.syncAccount(key, username);
      } catch (e) {
        if (!isRefusal(e)) continue;
      }
      attempts.add(attempt);
      if (account && current()) this.deps.accepted(account);
    }
  }
}
