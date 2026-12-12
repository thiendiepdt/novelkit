import { Cat, Hourglass, Plus, ScanSearch, TrendingUp } from 'lucide-react';
import { STATUS_OPTIONS } from '../constants';
import type { BookStatus } from '../constants';

interface BookListToolbarProps {
  totalStories: number;
  loadingBooks: boolean;
  searchKeyword: string;
  statusFilter: BookStatus[];
  onSearchChange: (value: string) => void;
  onStatusToggle: (status: BookStatus) => void;
  onRefresh: () => void;
}

/**
 * Toolbar for the book list: status filter, search and refresh in one row (the actions are in
 * BookListActions on the title row; pages, tabs and the source filter in BookListFilters).
 */
export function BookListToolbar({
  totalStories,
  loadingBooks,
  searchKeyword,
  statusFilter,
  onSearchChange,
  onStatusToggle,
  onRefresh,
}: BookListToolbarProps) {
  // Two groups that wrap as wholes when the window narrows (labels never break inside a
  // button): title + status, search (takes the rest of its row).
  return (
    <div className="flex-shrink-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 mb-3 short:mb-2">
        {/* Title + status tabs */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="text-base font-semibold text-text-primary whitespace-nowrap flex items-center">
            Truyện của bạn
            {!loadingBooks && (
              <span className="text-text-dim font-normal ml-1.5 text-sm">({totalStories})</span>
            )}
          </h2>

          <div className="w-px h-5 bg-border-main"></div>

          <div className="flex gap-1.5">
            {STATUS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => onStatusToggle(opt.value)}
                className={`px-3 py-1.5 text-xs rounded-lg border transition-all duration-200 cursor-pointer flex items-center whitespace-nowrap ${
                  statusFilter.includes(opt.value)
                    ? 'bg-gold/15 border-gold/50 text-gold font-semibold'
                    : 'bg-bg-hover border-border-main text-text-secondary hover:border-border-hover hover:text-text-primary'
                }`}
              >
                <span className="mr-1.5 flex items-center justify-center">{opt.icon}</span>{opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search + refresh: the rest of the row, never squeezed below 16rem */}
        <div className="flex items-center gap-2 flex-1 min-w-64">
          <div className="relative flex-1 min-w-0 max-w-md">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim text-sm pointer-events-none">🔍</span>
            <input
              type="text"
              value={searchKeyword}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Tìm truyện..."
              className="w-full pl-9 pr-3 py-1.5 bg-bg-card border border-border-main rounded-lg text-sm text-text-primary placeholder:text-text-secondary/60 focus:outline-none focus:border-gold/50 transition-colors"
            />
            {searchKeyword && (
              <button
                onClick={() => onSearchChange('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-text-dim hover:text-text-secondary text-xs cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>
          <button
            onClick={onRefresh}
            disabled={loadingBooks}
            className="text-xs text-text-secondary hover:text-gold transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5 px-2 py-1.5 rounded hover:bg-bg-hover whitespace-nowrap"
          >
            <span>↻</span> <span>{loadingBooks ? 'Đang tải...' : 'Làm mới'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface BookListActionsProps {
  onCreate: () => void;
  onCheckAbandon: () => void;
  /** Open "Quét chương mới": stories whose folder is ahead of TTC. */
  onScanSync: () => void;
  /** Open "Sync lại Mèo Truyện"; the button shows only when `meoSynced` > 0. */
  onMeoResync: () => void;
  /** Stories of this account imported to Mèo Truyện before. */
  meoSynced: number;
  /** Open "Nổi bảng": the stories on the update-board server. */
  onOpenBoard: () => void;
  /** Stories the server is posting / has, for the button badge. */
  boardRunning: number;
  boardTotal: number;
}

/** The book list actions, on the page title row: right-aligned, also when they wrap. */
export function BookListActions({
  onCreate,
  onCheckAbandon,
  onScanSync,
  onMeoResync,
  meoSynced,
  onOpenBoard,
  boardRunning,
  boardTotal,
}: BookListActionsProps) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
      {meoSynced > 0 && (
        <button
          onClick={onMeoResync}
          title="Chọn các truyện đã sync lên Mèo Truyện và sync lại cả loạt (sau khi dịch lại)"
          className="text-xs font-medium text-purple border border-purple/40 hover:bg-purple/10 transition-colors cursor-pointer flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap"
        >
          <Cat size={14} /> Sync Mèo Truyện
          <span className="px-1.5 rounded-full text-[10px] font-bold bg-purple/20 text-purple">{meoSynced}</span>
        </button>
      )}
      <button
        onClick={onOpenBoard}
        title="Truyện đang nổi bảng qua server: tiến độ, lượt kế và lịch sử đăng"
        className="text-xs font-medium text-gold border border-gold/40 hover:bg-gold/10 transition-colors cursor-pointer flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap"
      >
        <TrendingUp size={14} /> Nổi bảng
        {boardTotal > 0 && (
          <span className={`px-1.5 rounded-full text-[10px] font-bold ${boardRunning > 0 ? 'bg-jade/20 text-jade' : 'bg-bg-hover text-text-dim'}`}>
            {boardRunning}/{boardTotal}
          </span>
        )}
      </button>
      <button
        onClick={onScanSync}
        title="Quét truyện có chương mới trong folder hoặc chương khác với TTC, rồi upload hàng loạt"
        className="text-xs font-medium text-gold border border-gold/40 hover:bg-gold/10 transition-colors cursor-pointer flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap"
      >
        <ScanSearch size={14} /> Quét chương mới
      </button>
      <button
        onClick={onCheckAbandon}
        title="Xem truyện đang ra sắp bị vô hố và reup chương 1 để làm mới ngày cập nhật"
        className="text-xs font-medium text-gold border border-gold/40 hover:bg-gold/10 transition-colors cursor-pointer flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap"
      >
        <Hourglass size={14} /> Check vô hố
      </button>
      <button
        onClick={onCreate}
        className="text-xs font-bold bg-gold text-bg-primary hover:bg-gold/90 transition-colors cursor-pointer flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap"
      >
        <Plus size={14} /> Đăng truyện mới
      </button>
    </div>
  );
}
