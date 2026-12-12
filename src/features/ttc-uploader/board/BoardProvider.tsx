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

/**
 * Keeps the app in step with the update-board server (desktop), whatever page is open: the
 * stories it publishes, the TTC cookies it uses, and the alerts. Sits outside `DripProvider`,
 * which must know the stories it may not drip.
 */
export function BoardProvider({ children }: { children: ReactNode }) {
  const { globalSettings, getSettingsForBook, updateBookSettings } = useSettingsContext();
  const apiKey = globalSettings.boardServer.apiKey;

  // The engine outlives renders: it reads the current settings through a ref.
  const live = useRef({ apiKey, getSettingsForBook, updateBookSettings });
  useEffect(() => {
    live.current = { apiKey, getSettingsForBook, updateBookSettings };
  });

  const [engine] = useState(
    () =>
      new BoardEngine({
        now: () => Date.now(),
        load: () => storeGet(BOARD_STORE_KEY),
        save: (json) => storeSet(BOARD_STORE_KEY, json),
        apiKey: () => live.current.apiKey,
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

  // Runs after the effect that updates `live`: the engine reads the new key.
  const keyRef = useRef(apiKey);
  useEffect(() => {
    if (keyRef.current === apiKey) return;
    keyRef.current = apiKey;
    engine.keyChanged();
  }, [engine, apiKey]);

  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  return <BoardContext.Provider value={{ engine, snapshot }}>{children}</BoardContext.Provider>;
}
