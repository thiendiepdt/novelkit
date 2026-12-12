import { storeGet, storeRemove } from '@/shared/utils/persistentStore';

/**
 * Where versions 1.5 to 1.8 kept the plans of "Nổi trên bảng cập nhật", which posted chapters to
 * TTC one by one from this machine. Nothing runs them any more (the update-board server took
 * over): they are only read to tell the user which stories stopped.
 */
const DRIP_STORE_KEY = 'nk_ttc_drip';

export interface EndedDrip {
  bookId: number;
  bookTitle: string;
  /** Username of the TTC account the story belongs to. */
  account: string;
  /** Last chapter on TTC and in the folder, when the plan was last looked at. */
  ttcChapters?: number;
  localChapters?: number;
}

function isEndedDrip(value: unknown): value is EndedDrip {
  const p = value as EndedDrip | null;
  return !!p && typeof p.bookId === 'number' && typeof p.bookTitle === 'string' && typeof p.account === 'string';
}

/** Every plan that was left, running or not, until the user dismisses them. */
export function loadEndedDrips(): EndedDrip[] {
  try {
    const plans = (JSON.parse(storeGet(DRIP_STORE_KEY) ?? 'null') as { plans?: unknown } | null)?.plans;
    return Array.isArray(plans) ? plans.filter(isEndedDrip) : [];
  } catch {
    return [];
  }
}

export function dismissEndedDrips(): void {
  storeRemove(DRIP_STORE_KEY);
}

/** How far a story got, at the last look. */
export function endedDripProgress({ ttcChapters, localChapters }: EndedDrip): string {
  // Not typed by the saved file: JSON turns a number that is none into null.
  if (typeof ttcChapters !== 'number') return 'chưa rõ đã đăng tới đâu';
  if (typeof localChapters !== 'number') return `TTC có ${ttcChapters} chương`;
  return `đã đăng ${Math.min(ttcChapters, localChapters)}/${localChapters} chương`;
}
