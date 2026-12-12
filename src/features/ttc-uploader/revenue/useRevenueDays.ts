import { useEffect, useState } from 'react';
import type { DayStats } from './ledger';
import type { Range } from './report';
import type { RevenueEngine } from './revenueEngine';

interface Loaded extends Range {
  engines: RevenueEngine[];
  /** By username. */
  days: Record<string, Record<string, DayStats>>;
}

/**
 * The days of a range for some accounts, from the files of this computer. `loaded` stays the previous
 * range until the new one is read, so the page keeps showing whole figures.
 *
 * @param engines - keep the array for as long as the accounts are the same
 * @param version - changes when the files may have: they are read again
 */
export function useRevenueDays(engines: RevenueEngine[], { from, to }: Range, version: string) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let latest = true;
    Promise.all(engines.map(async (engine) => [engine.account, await engine.loadDays(from, to)] as const)).then(
      (days) => {
        if (!latest) return;
        setLoaded({ engines, from, to, days: Object.fromEntries(days) });
        setError(null);
      },
      (e) => {
        if (latest) setError(e instanceof Error && e.message ? e.message : String(e));
      },
    );
    return () => {
      latest = false;
    };
  }, [engines, from, to, version]);

  // The figures of other accounts are never shown under the name of these.
  const own = loaded?.engines === engines ? loaded : null;
  return { loaded: own, error, loading: own === null || own.from !== from || own.to !== to };
}
