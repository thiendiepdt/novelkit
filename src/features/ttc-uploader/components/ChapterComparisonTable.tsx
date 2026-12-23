import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Scale } from 'lucide-react';
import { usePersistentState } from '@/shared/hooks/usePersistentState';
import { SHORT_CHAPTER_WORDS } from '../constants';
import type { SkippedChapter } from '../types';
import type { ChapterSyncAnalysis, ChapterSyncStatus, ComparableChapter } from '../utils/syncCompare';

const ROWS_PER_PAGE = 100;

const PAGE_BUTTON_CLASS =
  'px-2 py-0.5 text-[11px] whitespace-nowrap rounded border border-border-main bg-bg-hover text-text-secondary hover:text-text-primary disabled:opacity-30 cursor-pointer disabled:cursor-default transition-colors';

const STATUS_CLASS: Record<ChapterSyncStatus, string> = {
  match: 'bg-bg-hover text-text-dim border-border-main',
  changed: 'bg-gold/10 text-gold border-gold/30',
  new: 'bg-jade/10 text-jade border-jade/30',
};

/** A chapter left out for being too short, as far as the table needs to know it. */
export type SkippedRow = Pick<SkippedChapter, 'title' | 'word_count' | 'after'>;

type ComparisonRow = ChapterSyncAnalysis<ComparableChapter>['rows'][number];
type DisplayRow = { row: ComparisonRow } | { skipped: SkippedRow; key: string };

const NO_SKIPPED: SkippedRow[] = [];

/** The compared rows with each left-out chapter after the posted chapter it followed in the folder. */
function withSkipped(rows: ComparisonRow[], skipped: SkippedRow[]): DisplayRow[] {
  const shown: DisplayRow[] = [];
  let next = 0;
  const emitBefore = (index: number) => {
    for (; next < skipped.length && skipped[next].after < index; next++) {
      shown.push({ skipped: skipped[next], key: `skipped-${skipped[next].after}-${next}` });
    }
  };
  for (const row of rows) {
    emitBefore(row.local.index);
    shown.push({ row });
  }
  emitBefore(Infinity);
  return shown;
}

interface ChapterComparisonTableProps {
  title: string;
  /** What is compared with TTC, as the columns name it: "Máy", "Server". */
  sourceName: string;
  /** The counters next to the title. */
  counts: string[];
  analysis: ChapterSyncAnalysis<ComparableChapter>;
  statusText: Record<ChapterSyncStatus, string>;
  /** Text next to a spinner, in place of the rows; null when nothing is loading. */
  loading: string | null;
  /** Shown when there is no chapter to compare. */
  empty: ReactNode;
  /** In the header, after the title: the conclusion, and what can be done. */
  children?: ReactNode;
  /** Chapters left out of what goes to TTC: told in the header, listed only when asked. Display only. */
  skipped?: SkippedRow[];
}

/** A left-out chapter among the compared ones: dimmed, without a TTC number. */
function SkippedTableRow({ chapter }: { chapter: SkippedRow }) {
  return (
    <tr className="opacity-50 text-text-primary">
      <td className="px-4 py-2 text-center text-text-dim text-xs font-mono">–</td>
      <td className="px-4 py-2 text-text-dim italic">-</td>
      <td className="px-4 py-2 text-right text-text-dim text-xs font-mono">-</td>
      <td className="px-4 py-2 max-w-[150px] md:max-w-[200px] truncate border-l border-border-main bg-bg-primary/10">
        {chapter.title}
      </td>
      <td className="px-4 py-2 text-right text-text-dim text-xs font-mono bg-bg-primary/10">
        {chapter.word_count.toLocaleString()}
      </td>
      <td className="px-4 py-2 text-center">
        <span className={`inline-block px-2 py-0.5 border rounded text-[10px] uppercase font-semibold ${STATUS_CLASS.match}`}>
          Bỏ · dưới {SHORT_CHAPTER_WORDS} chữ
        </span>
      </td>
    </tr>
  );
}

/**
 * Chapters of one source next to those of TTC, with the verdict on each. Opens on the page of the
 * first changed chapter, and scrolls to it, whenever the comparison changes.
 */
export function ChapterComparisonTable({
  title,
  sourceName,
  counts,
  analysis,
  statusText,
  loading,
  empty,
  children,
  skipped = NO_SKIPPED,
}: ChapterComparisonTableProps) {
  const [page, setPage] = useState(0);
  const [showSkipped, setShowSkipped] = usePersistentState<boolean>('nk_ttc_show_skipped_short', false);

  const displayRows = useMemo(
    () => withSkipped(analysis.rows, showSkipped ? skipped : NO_SKIPPED),
    [analysis.rows, skipped, showSkipped],
  );

  // Pagination
  const totalPages = Math.ceil(displayRows.length / ROWS_PER_PAGE);
  const paginatedRows = useMemo(() => {
    const start = page * ROWS_PER_PAGE;
    return displayRows.slice(start, start + ROWS_PER_PAGE);
  }, [displayRows, page]);

  // Fewer rows than before (left-out ones hidden): never stay on a page that is gone. Before the
  // navigation below, whose page wins when both happen in one render.
  const lastPage = Math.max(0, totalPages - 1);
  if (page > lastPage) setPage(lastPage);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollTriggerId, setScrollTriggerId] = useState(0);

  // Auto-navigate to the page containing the first changed chapter, or reset to 0, whenever
  // the comparison changes. Adjusted while rendering (React's pattern for state derived from
  // props) rather than in an effect; null at first so the initial comparison navigates too.
  const [navigatedFor, setNavigatedFor] = useState<typeof analysis | null>(null);
  if (navigatedFor !== analysis) {
    setNavigatedFor(analysis);
    const targetArrayIndex = analysis.firstChangedIndex === null
      ? -1
      : displayRows.findIndex(r => 'row' in r && r.row.local.index === analysis.firstChangedIndex);
    if (targetArrayIndex >= 0) {
      setPage(Math.floor(targetArrayIndex / ROWS_PER_PAGE));
      setScrollTriggerId(id => id + 1); // Trigger scroll
    } else {
      setPage(0);
    }
  }

  // Auto-scroll to the row
  useEffect(() => {
    if (scrollTriggerId === 0 || analysis.firstChangedIndex === null) return;

    // Delay to allow DOM update and initial slideUp animation to complete. On another page than
    // the one of the chapter, there is no such row and nothing moves.
    const timer = setTimeout(() => {
      const row = scrollContainerRef.current?.querySelector(`tr[data-chapter-index="${analysis.firstChangedIndex}"]`);
      row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 400);
    return () => clearTimeout(timer);
  }, [scrollTriggerId, page, analysis.firstChangedIndex]);

  return (
    // At least 18rem tall: in a short window the page scrolls rather than squeezing the rows away.
    <div className="bg-bg-card border border-border-main rounded-xl overflow-hidden mt-4 short:mt-2 flex flex-col flex-1 min-h-[18rem]" style={{ animation: 'slideUp 0.3s ease-out 0.1s both' }}>
      {/* Header: title, conclusion and pages on one row (wraps in a narrow window) */}
      <div className="flex-shrink-0 px-4 py-2 bg-bg-hover/50 border-b border-border-main z-10 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-sm font-semibold text-text-primary flex items-center gap-2 whitespace-nowrap">
          <span><Scale size={18} /></span> {title}
          {counts.map((text) => (
            <span key={text} className="text-xs font-normal text-text-dim bg-bg-primary px-2 py-0.5 rounded-full">
              {text}
            </span>
          ))}
        </h2>

        {children}

        {skipped.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-text-secondary">
            <span>Đã bỏ {skipped.length} chương dưới {SHORT_CHAPTER_WORDS} chữ, không đăng lên TTC.</span>
            <button
              type="button"
              onClick={() => {
                // Hiding can clamp the page onto the changed chapter: drop the jump, so that only
                // the next comparison scrolls again.
                setScrollTriggerId(0);
                setShowSkipped(shown => !shown);
              }}
              className="px-2 py-0.5 rounded border border-border-main bg-bg-hover text-text-secondary hover:text-text-primary cursor-pointer transition-colors whitespace-nowrap"
            >
              {showSkipped ? 'Ẩn chương đã bỏ' : 'Hiện chương đã bỏ'}
            </button>
          </div>
        )}

      {/* Pagination controls */}
      {totalPages > 1 && (
        <div className="flex items-center gap-3 ml-auto">
          <span className="text-[11px] text-text-dim whitespace-nowrap">
            Hiện {page * ROWS_PER_PAGE + 1}–{Math.min((page + 1) * ROWS_PER_PAGE, displayRows.length)} / {displayRows.length}
          </span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage(0)} disabled={page === 0} className={PAGE_BUTTON_CLASS}>
              <ChevronsLeft size={12} className="inline mr-0.5 -mt-0.5" /> Đầu
            </button>
            <button
              onClick={() => setPage(p => Math.max(0, p - 1))}
              disabled={page === 0}
              className={PAGE_BUTTON_CLASS}
            >
              <ChevronLeft size={12} className="inline mr-0.5 -mt-0.5" /> Trước
            </button>
            <span className="text-[11px] text-text-dim px-2">
              {page + 1}/{totalPages}
            </span>
            <button
              onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
              disabled={page >= totalPages - 1}
              className={PAGE_BUTTON_CLASS}
            >
              Sau <ChevronRight size={12} className="inline ml-0.5 -mt-0.5" />
            </button>
            <button onClick={() => setPage(totalPages - 1)} disabled={page >= totalPages - 1} className={PAGE_BUTTON_CLASS}>
              Cuối <ChevronsRight size={12} className="inline ml-0.5 -mt-0.5" />
            </button>
          </div>
        </div>
      )}
      </div>

      {/* Table */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto relative min-h-0">
        {loading !== null ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-text-dim">
            <div className="w-6 h-6 border-2 border-gold border-t-transparent rounded-full animate-spin" />
            <span>{loading}</span>
          </div>
        ) : displayRows.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-text-dim">{empty}</div>
        ) : (
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-bg-hover/80 backdrop-blur-md sticky top-0 z-10 text-xs text-text-secondary shadow-sm">
              <tr>
                <th className="px-4 py-2 font-medium w-16 text-center border-b border-border-main">Chương</th>
                <th className="px-4 py-2 font-medium border-b border-border-main">Tên (TTC)</th>
                <th className="px-4 py-2 font-medium w-24 text-right border-b border-border-main">Chữ (TTC)</th>
                <th className="px-4 py-2 font-medium border-b border-border-main border-l bg-bg-primary/30">Tên ({sourceName})</th>
                <th className="px-4 py-2 font-medium w-24 text-right border-b border-border-main bg-bg-primary/30">Chữ ({sourceName})</th>
                <th className="px-4 py-2 font-medium w-40 text-center border-b border-border-main">Đánh giá</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-main">
              {paginatedRows.map((item) => {
                if (!('row' in item)) return <SkippedTableRow key={item.key} chapter={item.skipped} />;
                const { row } = item;
                return (
                  <tr key={row.local.index} data-chapter-index={row.local.index} className="hover:bg-bg-hover/50 transition-colors text-text-primary">
                    <td className="px-4 py-2 text-center text-text-dim text-xs font-mono">{row.local.index}</td>

                    {/* TTC Data */}
                    <td className={`px-4 py-2 max-w-[150px] md:max-w-[200px] truncate ${!row.remote ? 'text-text-dim italic' : ''}`}>
                      {row.remote ? row.remote.title : '-'}
                    </td>
                    <td className="px-4 py-2 text-right text-text-dim text-xs font-mono">
                      {row.remote && row.remote.wordCount > 0 ? row.remote.wordCount.toLocaleString() : '-'}
                    </td>

                    {/* Data of the source */}
                    <td className="px-4 py-2 max-w-[150px] md:max-w-[200px] truncate border-l border-border-main bg-bg-primary/10">
                      {row.local.title}
                    </td>
                    <td className="px-4 py-2 text-right text-text-dim text-xs font-mono bg-bg-primary/10">
                      {row.local.word_count.toLocaleString()}
                    </td>

                    {/* Status */}
                    <td className="px-4 py-2 text-center">
                      <span className={`inline-block px-2 py-0.5 border rounded text-[10px] uppercase font-semibold ${STATUS_CLASS[row.status]}`}>
                        {statusText[row.status]}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
