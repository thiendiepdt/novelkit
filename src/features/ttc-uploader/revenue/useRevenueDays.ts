import { useEffect, useState } from 'react';
import type { DayStats } from './ledger';
import type { Range } from './report';
import type { RevenueEngine, RevenueSnapshot } from './revenueEngine';

interface Loaded extends Range {
  account: string;
  days: Record<string, DayStats>;
}

/**
 * The days of a range, from the files of this computer. `loaded` stays the previous range until the
 * new one is read, so the page keeps showing whole figures; it is read again after each sync.
 */
export function useRevenueDays(engine: RevenueEngine | null, snapshot: RevenueSnapshot | null, { from, to }: Range) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const version = `${snapshot?.todayKey}|${snapshot?.lastSyncAt}`;

  useEffect(() => {
    if (!engine) return;
    let latest = true;
    engine.loadDays(from, to).then(
      (days) => {
        if (!latest) return;
        setLoaded({ account: engine.account, from, to, days });
        setError(null);
      },
      (e) => {
        if (latest) setError(e instanceof Error && e.message ? e.message : String(e));
      },
    );
    return () => {
      latest = false;
    };
  }, [engine, from, to, version]);

  // Another account's figures are never shown under this one's name.
  const own = loaded && loaded.account === engine?.account ? loaded : null;
  return { loaded: own, error, loading: own === null || own.from !== from || own.to !== to };
}
