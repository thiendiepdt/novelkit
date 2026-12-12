import { createContext, useContext } from 'react';
import type { RevenueEngine, RevenueSnapshot } from './revenueEngine';
import type { AccountRevenue } from './revenueEngines';

export interface RevenueContextValue {
  /** Of the active account; null on the web and while no TTC account is active. */
  engine: RevenueEngine | null;
  snapshot: RevenueSnapshot | null;
  /** Every account logged in on this computer. */
  accounts: AccountRevenue[];
  /** Their engines, in an array that changes only when the accounts do. */
  engines: RevenueEngine[];
}

export const RevenueContext = createContext<RevenueContextValue>({ engine: null, snapshot: null, accounts: [], engines: [] });

export const useRevenue = () => useContext(RevenueContext);
