import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useSettingsContext } from '@/features/settings/context/SettingsContext';
import { storeGet, storeSet } from '@/shared/utils/persistentStore';
import { notifyUser } from '@/shared/utils/notify';
import { ACCOUNTS_CHANGED_EVENT } from '../hooks/useActiveTtcAccount';
import type { TtcAccountsView } from '../types';
import { BoardContext } from './boardContextDefs';
import { BOARD_STORE_KEY, BoardEngine } from './boardEngine';
import { bookSections } from './boardState';
import { boardClient } from './client';

/** A key typed by hand is used once the typing pauses, not at every character. */
const KEY_SETTLE_MS = 800;

/**
 * Keeps the app in step with the update-board server (desktop), whatever page is open: the
 * stories it publishes, the TTC cookies it uses, and the alerts. Sits outside `DripProvider`,
 * which must know the stories it may not drip.
 */
export function BoardProvider({ children }: { children: ReactNode }) {
  const { globalSettings, getSettingsForBook, updateBookSettings } = useSettingsContext();
  const apiKey = globalSettings.boardServer.apiKey;

  // The engine outlives renders: it reads the current settings through a ref.
  const live = useRef({ getSettingsForBook, updateBookSettings });
  useEffect(() => {
    live.current = { getSettingsForBook, updateBookSettings };
  });
  /** The key the engine works with: the setting, or the one before while another is being typed. */
  const usedKey = useRef(apiKey);

  const [engine] = useState(
    () =>
      new BoardEngine({
        now: () => Date.now(),
        load: () => storeGet(BOARD_STORE_KEY),
        save: (json) => storeSet(BOARD_STORE_KEY, json),
        apiKey: () => usedKey.current,
        client: boardClient,
        localAccounts: async () => {
          // Loaded on demand: the web build has no Tauri runtime to import.
          const { invoke } = await import('@tauri-apps/api/core');
          return (await invoke<TtcAccountsView>('ttc_list_accounts')).accounts;
        },
        settingsFor: (bookId) => live.current.getSettingsForBook(bookId),
        writeBookSettings: (bookId, patch) => {
          const { splitter, ttcUploader } = bookSections(patch);
          if (Object.keys(splitter).length > 0) live.current.updateBookSettings(bookId, 'splitter', splitter);
          if (Object.keys(ttcUploader).length > 0) live.current.updateBookSettings(bookId, 'ttcUploader', ttcUploader);
        },
        notify: (title, body) => void notifyUser(title, body),
        schedule: (fn, ms) => {
          const timer = setTimeout(fn, ms);
          return () => clearTimeout(timer);
        },
      }),
  );

  useEffect(() => {
    engine.start();
    let unlisten: (() => void) | undefined;
    let left = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const stop = await listen(ACCOUNTS_CHANGED_EVENT, () => void engine.accountsChanged());
        if (left) stop();
        else unlisten = stop;
      } catch (e) {
        // Logins are then synced at the next refresh.
        console.error('Cannot follow the TTC accounts:', e);
      }
    })();
    return () => {
      left = true;
      unlisten?.();
      engine.stop();
    };
  }, [engine]);

  useEffect(() => {
    if (usedKey.current === apiKey) return;
    // Both in one step: the engine never meets the new key with what it knows of the old one.
    const use = () => {
      usedKey.current = apiKey;
      engine.keyChanged();
    };
    if (apiKey === '') {
      use();
      return;
    }
    const timer = setTimeout(use, KEY_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [engine, apiKey]);

  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  return <BoardContext.Provider value={{ engine, snapshot }}>{children}</BoardContext.Provider>;
}
