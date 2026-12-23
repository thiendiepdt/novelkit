import { useMemo } from 'react';
import { AlertTriangle, Lightbulb, RefreshCw } from 'lucide-react';
import type { BoardEngine } from '../board/boardEngine';
import { comparisonText } from '../board/format';
import type { StoryView } from '../board/types';
import { useServerComparison } from '../hooks/useServerComparison';
import { compareChapters } from '../utils/syncCompare';
import { ChapterComparisonTable } from './ChapterComparisonTable';

const ALL_LEFT_OUT = 'Mọi chương của truyện này đều dưới 500 chữ nên bị bỏ, server không đăng chương nào.';
const STATUS_TEXT = { match: 'Khớp', changed: 'Khác nhau', new: 'Chưa lên TTC' } as const;

interface ServerComparisonTableProps {
  engine: BoardEngine;
  story: StoryView;
  /** Username of the active TTC account. */
  account: string;
}

/**
 * The chapters the update-board server holds for a story, cut with the settings saved there, next
 * to those on TTC: what is posted, what is still to come, and what the server will overwrite.
 */
export function ServerComparisonTable({ engine, story, account }: ServerComparisonTableProps) {
  const { data, error, loading, reload } = useServerComparison(engine, story, account);
  const analysis = useMemo(() => compareChapters(data?.server ?? [], data?.ttc ?? []), [data]);
  const text = error ?? (data && data.server.length > 0 ? comparisonText(story, analysis) : null);

  return (
    <ChapterComparisonTable
      title="So sánh server & TTC"
      sourceName="Server"
      counts={data ? [`${data.server.length} chương trên server`, `${data.ttc.length} chương TTC`] : []}
      analysis={analysis}
      skipped={data?.skipped ?? undefined}
      statusText={STATUS_TEXT}
      loading={loading && !data ? 'Đang tải danh sách chương từ server và TTC...' : null}
      empty={!data ? 'Chưa tải được danh sách chương.' : data.skipped?.length ? ALL_LEFT_OUT : 'Server chưa có chương nào của truyện này. Đẩy folder lên server trước.'}
    >
      {text !== null && (
        <div
          role={error ? 'alert' : undefined}
          className={`flex items-center bg-bg-primary border px-3 py-1 rounded-lg flex-1 min-w-64 ${
            error ? 'border-crimson/30 text-crimson' : 'border-border-main text-text-secondary'
          }`}
        >
          <span className="text-[11px] truncate flex-1 min-w-0" title={text}>
            {error ? <AlertTriangle size={12} className="inline mr-1 -mt-0.5" /> : <Lightbulb size={12} className="inline mr-1 -mt-0.5" />} {text}
          </span>
        </div>
      )}
      <button
        type="button"
        onClick={reload}
        disabled={loading}
        className="ml-auto text-xs px-2.5 py-1 bg-bg-hover border border-border-main text-text-secondary rounded hover:text-text-primary hover:border-border-hover transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default flex items-center gap-1.5 whitespace-nowrap"
      >
        <RefreshCw size={12} className={loading ? 'motion-safe:animate-spin' : ''} /> Làm mới
      </button>
    </ChapterComparisonTable>
  );
}
