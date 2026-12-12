import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '@/shared/utils/platform';
import type { TtcAccountsView } from '../types';

/** Emitted by the Rust side (`ttc::session`) whenever the list or the active account changes. */
export const ACCOUNTS_CHANGED_EVENT = 'ttc://accounts-changed';

/**
 * The saved TTC accounts, read without asking TTC and kept current when one is switched to,
 * added or logged out. Null while loading and on the web.
 */
export function useTtcAccounts(): TtcAccountsView | null {
  const [view, setView] = useState<TtcAccountsView | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const apply = (next: TtcAccountsView) => {
      if (!cancelled) setView(next);
    };
    invoke<TtcAccountsView>('ttc_list_accounts').then(apply).catch(() => {});
    const unlisten = listen<TtcAccountsView>(ACCOUNTS_CHANGED_EVENT, (e) => apply(e.payload));
    return () => {
      cancelled = true;
      unlisten.then((stop) => stop()).catch(() => {});
    };
  }, []);
  return view;
}

/**
 * Username of the active TTC account (for views that only need to know whose data to show,
 * like the settings page). Null while loading, on the web, with no account, or for a migrated
 * session whose username is not known yet.
 */
export function useActiveTtcAccount(): string | null {
  return useTtcAccounts()?.active || null;
}
