import type { TtcChapter, ParsedChapter, SyncMode } from '../types';
import { useMemo } from 'react';
import { Lightbulb } from 'lucide-react';
import { Tooltip } from '@/shared/components';
import { ALL_LEFT_OUT } from '../utils/noChapters';
import { compareChapters } from '../utils/syncCompare';
import { ChapterComparisonTable, type SkippedRow } from './ChapterComparisonTable';

const STATUS_TEXT = { match: 'Khớp (Bỏ qua)', changed: 'Có thay đổi (Cần ghi đè)', new: 'Chương mới (Thêm vào)' } as const;

interface ResyncComparisonTableProps {
  remoteChapters: TtcChapter[];
  localChapters: ParsedChapter[];
  loading?: boolean;
  /** Chapters of the folder that are not posted for being too short. */
  skipped?: SkippedRow[];
  onAutoSelectMode: (mode: SyncMode, fromIndex?: number, toIndex?: number) => void;
}

/** The folder of this machine next to TTC, with the sync mode to upload it with. */
export function ResyncComparisonTable({
  remoteChapters,
  localChapters,
  loading = false,
  skipped,
  onAutoSelectMode,
}: ResyncComparisonTableProps) {
  // Compute analysis and recommendation (remoteChapters is pre-sorted ascending in the hook)
  const analysis = useMemo(() => compareChapters(localChapters, remoteChapters), [localChapters, remoteChapters]);
  const { newCount, firstChangedIndex, maxLocalIndex } = analysis;

  let recommendedMode: SyncMode = 'all';
  let recFromIndex = 1;
  let recommendationText = 'Mọi chương đều khớp. Không cần cập nhật.';
  if (firstChangedIndex !== null) {
    recommendedMode = 'range';
    recFromIndex = firstChangedIndex;
    recommendationText = `Phát hiện thay đổi từ chương ${recFromIndex}. Đề xuất: Ghi đè theo vùng (Range) từ chương ${recFromIndex} đến ${maxLocalIndex}.`;
  } else if (newCount > 0) {
    recommendedMode = 'append';
    recommendationText = `Tất cả chương cũ đều khớp. Đề xuất: Tiếp nối (Append) để thêm ${newCount} chương mới.`;
  }

  return (
    <ChapterComparisonTable
      title="So sánh & Đồng bộ dữ liệu"
      sourceName="Máy"
      counts={[`${localChapters.length} chương trong máy`, `${remoteChapters.length} chương TTC`]}
      analysis={analysis}
      skipped={skipped}
      statusText={STATUS_TEXT}
      loading={loading ? 'Đang tải toàn bộ danh sách chương từ TTC...' : null}
      empty={skipped && skipped.length > 0 ? `${ALL_LEFT_OUT}.` : 'Vui lòng chọn Folder để phân tích chương trong máy.'}
    >
      {localChapters.length > 0 && (
        <div className="flex items-center gap-3 bg-bg-primary border border-border-main px-3 py-1 rounded-lg flex-1 min-w-64">
          <span className="text-[11px] text-text-secondary truncate flex-1 min-w-0" title={recommendationText}>
            <Lightbulb size={12} className="inline mr-1 -mt-0.5" /> {recommendationText}
          </span>
          {recommendedMode !== 'all' && (
            <Tooltip content="Áp dụng chế độ đồng bộ được đề xuất vào thanh Upload" side="bottom">
              <button
                onClick={() => onAutoSelectMode(recommendedMode, recFromIndex, maxLocalIndex)}
                className="text-xs px-2.5 py-1 bg-gold/10 border border-gold/30 text-gold rounded hover:bg-gold/20 hover:border-gold/50 transition-colors cursor-pointer font-medium whitespace-nowrap"
              >
                Chọn Mode này
              </button>
            </Tooltip>
          )}
        </div>
      )}
    </ChapterComparisonTable>
  );
}
