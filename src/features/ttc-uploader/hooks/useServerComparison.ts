import { useEffect, useState } from 'react';
import type { BoardEngine } from '../board/boardEngine';
import { describeBoardError } from '../board/client';
import type { StoryView } from '../board/types';
import type { SkippedRow } from '../components/ChapterComparisonTable';
import type { TtcChapter } from '../types';
import type { ComparableChapter } from '../utils/syncCompare';
import { fetchAllChapters } from '../utils/ttcLists';

interface Comparison {
  /** The chapters as the server posts them. */
  server: ComparableChapter[];
  ttc: TtcChapter[];
  /** The chapters the server leaves out; null when it cannot tell. */
  skipped: SkippedRow[] | null;
}

/**
 * The chapters of a story on the server and those on TTC, read together: when it is first shown,
 * and again once the server's story tells that either changed (posted, pushed, other settings).
 *
 * @param account - username whose TTC session reads the chapters
 */
export function useServerComparison(engine: BoardEngine, story: StoryView, account: string) {
  const [data, setData] = useState<Comparison | null>(null);
  /** Why the last reading failed; what was read before it stays in `data`. */
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** Counts the presses of "Làm mới". */
  const [attempt, setAttempt] = useState(0);

  const { ttcBookId: bookId, ttcLastChapter, originalsTotal, partsTotal, partsStale, lastBoardPostAt, settings } = story;
  const version = JSON.stringify([ttcLastChapter, originalsTotal, partsTotal, partsStale, lastBoardPostAt, settings]);
  useEffect(() => {
    // Only the latest reading counts.
    let latest = true;
    // The left-out list only feeds a notice: the comparison is shown without it.
    Promise.all([engine.parts(bookId), fetchAllChapters(bookId, account), engine.skipped(bookId).catch(() => null)])
      .then(
        ([parts, ttc, skipped]) => {
          if (!latest) return;
          setData({
            server: parts.map(({ index, title, wordCount }) => ({ index, title, word_count: wordCount })),
            ttc,
            skipped: skipped && skipped.map(({ title, wordCount, after }) => ({ title, word_count: wordCount, after })),
          });
          setError(null);
        },
        (e) => {
          if (latest) setError(describeBoardError(e));
        },
      )
      .finally(() => {
        if (latest) setLoading(false);
      });
    return () => {
      latest = false;
    };
  }, [engine, bookId, account, version, attempt]);

  const reload = () => {
    setLoading(true);
    setAttempt((n) => n + 1);
  };
  return { data, error, loading, reload };
}
