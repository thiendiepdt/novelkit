import { accountLabel } from '../utils/accountLabel';
import type { TtcAccountInfo } from '../types';
import { BACKGROUND_POLL_MS, POLL_MS, RevenueEngine, type RevenueSnapshot } from './revenueEngine';

/** The revenue of one of the accounts logged in on this computer. */
export interface AccountRevenue {
  /** Display name. */
  name: string;
  engine: RevenueEngine;
  snapshot: RevenueSnapshot;
}

export interface RevenueState {
  /** Username of the active account. */
  active: string | null;
  /** In the order of the account menu. */
  accounts: AccountRevenue[];
  /** The engines of `accounts`, in an array that changes only when the accounts do. */
  engines: RevenueEngine[];
}

interface Running {
  name: string;
  engine: RevenueEngine;
  unsubscribe: () => void;
}

/**
 * One `RevenueEngine` per saved account: TTC drops notifications after about a week, so an account
 * that is seldom the active one would lose days otherwise. The active one is read more often.
 * A plain store for `useSyncExternalStore`.
 */
export class RevenueEngines {
  private running = new Map<string, Running>();
  private listeners = new Set<() => void>();
  private state: RevenueState = { active: null, accounts: [], engines: [] };
  private readonly create: (account: string) => RevenueEngine;

  constructor(create: (account: string) => RevenueEngine = (account) => new RevenueEngine(account)) {
    this.create = create;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  /** Follow the saved accounts: start the new ones, stop those logged out, keep the others going. */
  setAccounts(infos: Pick<TtcAccountInfo, 'username' | 'displayName'>[], active: string | null): void {
    // A migrated session has no username until it was verified: its files would have no name.
    const known = infos.filter((info) => info.username !== '');
    for (const [account, { engine, unsubscribe }] of this.running) {
      if (known.some((info) => info.username === account)) continue;
      unsubscribe();
      engine.stop();
      this.running.delete(account);
    }
    const next = new Map<string, Running>();
    for (const info of known) {
      const account = info.username;
      const name = accountLabel({ ...info, needsLogin: false, loggedInAt: null });
      const pace = account === active ? POLL_MS : BACKGROUND_POLL_MS;
      const old = this.running.get(account);
      if (old) {
        old.engine.setPace(pace);
        next.set(account, { ...old, name });
        continue;
      }
      const engine = this.create(account);
      engine.setPace(pace);
      next.set(account, { name, engine, unsubscribe: engine.subscribe(() => this.publish()) });
      engine.start();
    }
    this.running = next;
    this.state = { ...this.state, active, engines: [...next.values()].map((r) => r.engine) };
    this.publish();
  }

  stop(): void {
    this.setAccounts([], null);
  }

  private publish() {
    this.state = {
      ...this.state,
      accounts: [...this.running.values()].map(({ name, engine }) => ({ name, engine, snapshot: engine.getSnapshot() })),
    };
    this.listeners.forEach((l) => l());
  }
}
