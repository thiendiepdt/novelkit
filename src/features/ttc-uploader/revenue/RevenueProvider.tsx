import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTtcAccounts } from '../hooks/useActiveTtcAccount';
import { RevenueContext } from './revenueContextDefs';
import { RevenueEngines } from './revenueEngines';

/**
 * Revenue of every TTC account logged in on this computer, for the whole app: the header ticker
 * shows the active one, the page "Doanh thu" any of them or all together.
 */
export function RevenueProvider({ children }: { children: ReactNode }) {
  const saved = useTtcAccounts();
  const [store] = useState(() => new RevenueEngines());

  useEffect(() => {
    if (saved) store.setAccounts(saved.accounts, saved.active || null);
  }, [store, saved]);
  useEffect(() => () => store.stop(), [store]);

  const { active, accounts, engines } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const value = useMemo(() => {
    const own = accounts.find((a) => a.engine.account === active);
    return { engine: own?.engine ?? null, snapshot: own?.snapshot ?? null, accounts, engines };
  }, [active, accounts, engines]);
  return <RevenueContext.Provider value={value}>{children}</RevenueContext.Provider>;
}
