import { useEffect, useRef, useState } from 'react';
import { ListOrdered, Loader2, RefreshCw, ScanSearch, Upload } from 'lucide-react';
import { useUploadQueueContext } from '@/shared/context/UploadQueueContext';
import type { UploadJob } from '@/shared/context/uploadQueueDefs';
import { useSyncScan, type EnqueueResult, type ServerJob, type SyncRow, type SyncRowState } from '../hooks/useSyncScan';
import { loadEndedDrips } from '../utils/endedDrips';
import type { TtcStory } from '../types';

interface SyncScanModalProps {
  /** Username of the active TTC account; the queued uploads are pinned to it. */
  account?: string | null;
  onClose: () => void;
  /** Open the sync page of a story (to look at the comparison, or pick its folder). */
  onOpenBook: (book: TtcStory) => void;
}

const JOB_BADGE: Record<UploadJob['status'], { label: string; className: string }> = {
  pending: { label: 'Đang chờ', className: 'border-border-main text-text-secondary' },
  uploading: { label: 'Đang up...', className: 'border-gold/40 bg-gold/10 text-gold' },
  done: { label: 'Đã upload', className: 'border-jade/40 bg-jade/10 text-jade' },
  error: { label: 'Lỗi', className: 'border-crimson/40 bg-crimson/10 text-crimson' },
};

/** A push to the server is not an upload to TTC: its words differ. */
const SERVER_JOB_LABEL: Record<UploadJob['status'], string> = {
  pending: 'Đang chờ',
  uploading: 'Đang đẩy...',
  done: 'Đã đẩy',
  error: 'Lỗi',
};

type SyncFilter = 'all' | 'new' | 'changed' | 'synced' | 'invalid';

const FILTERS: { value: SyncFilter; label: string; countClass: string }[] = [
  { value: 'all', label: 'Tất cả', countClass: 'text-text-dim' },
  { value: 'new', label: 'Chương mới', countClass: 'text-gold' },
  { value: 'changed', label: 'Chưa đồng bộ', countClass: 'text-crimson/90' },
  { value: 'synced', label: 'Đã đồng bộ', countClass: 'text-jade' },
  { value: 'invalid', label: 'Lỗi', countClass: 'text-crimson/90' },
];

/** Whether the row is pushed to the server instead of uploaded to TTC. */
const isServerRow = (state: SyncRowState) => state.kind === 'server-new' || state.kind === 'server-changed';
/** Rows that go through the server's engine: a push, or a story it has a command at work for. */
const hasServerJob = (state: SyncRowState) => isServerRow(state) || state.kind === 'server-busy';
const hasUpload = (row: SyncRow) => row.state.kind === 'new' || row.state.kind === 'changed' || isServerRow(row.state);
/** The tab a row belongs to: a push to the server sits with the upload it replaces. */
const FILTER_OF: Partial<Record<SyncRow['state']['kind'], SyncFilter>> = { 'server-new': 'new', 'server-changed': 'changed' };
const inFilter = (row: SyncRow, filter: SyncFilter) =>
  filter === 'all' || (FILTER_OF[row.state.kind] ?? row.state.kind) === filter;
/** What pressing the button did, in words; not a success when nothing was queued. */
function noticeOf({ uploads, pushes, locked }: EnqueueResult): { text: string; ok: boolean } {
  const parts: string[] = [];
  if (uploads > 0) parts.push(`Đã thêm ${uploads} truyện vào hàng đợi upload.`);
  if (pushes > 0) parts.push(`Đang đẩy ${pushes} truyện lên server, xem tiến độ ở từng truyện.`);
  if (locked > 0) {
    const skipped = `${locked} truyện bị bỏ qua vì đã nổi bảng qua server`;
    parts.push(uploads + pushes > 0 ? `${skipped}.` : `${skipped}: không có truyện nào được thêm.`);
  }
  return { text: parts.join(' ') || 'Không có truyện nào được thêm.', ok: uploads + pushes > 0 };
}

/**
 * "Quét chương mới": every story with a folder, compared with its chapters on TTC. Stories
 * with only new chapters are preselected (append); stories where a chapter on TTC differs
 * from the folder are listed but left for the user to pick (overwrite from the first difference).
 */
export function SyncScanModal({ account, onClose, onOpenBook }: SyncScanModalProps) {
  const { rows, loadingBooks, checking, checkedCount, noFolderCount, error, jobIds, serverJobs, runScan, enqueue } = useSyncScan(account);
  const { jobs } = useUploadQueueContext();
  /** Explicit picks of the user; rows without one follow the default (only new chapters). */
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const [filter, setFilter] = useState<SyncFilter>('all');
  // Stories that were posted bit by bit from this machine, until their notice is dismissed: one press
  // here would post all the rest at once, which cannot be undone.
  const [endedDrips] = useState(() => new Set(loadEndedDrips().map(d => d.bookId)));
  const wasDripping = (row: SyncRow) => row.state.kind === 'new' && endedDrips.has(row.book.id);
  /** Only the stories with just new chapters are preselected. */
  const preselected = (row: SyncRow) => (row.state.kind === 'new' && !wasDripping(row)) || row.state.kind === 'server-new';

  useEffect(() => {
    runScan();
  }, [runScan]);

  // Keep the story being scanned in view, until the user scrolls the list themselves.
  const listRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLLIElement>(null);
  const [followActive, setFollowActive] = useState(true);
  const activeId = rows.find(r => r.state.kind === 'checking')?.book.id;
  useEffect(() => {
    if (followActive && activeId !== undefined) activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId, followActive]);

  const jobOf = (row: SyncRow): Pick<UploadJob, 'status' | 'error'> | undefined => {
    if (hasServerJob(row.state)) return serverJobs[row.book.id] as ServerJob | undefined;
    const id = jobIds[row.book.id];
    return id ? jobs.find(j => j.id === id) : undefined;
  };
  // A failed upload can be queued again; one that is queued, running or done cannot.
  const selectable = (row: SyncRow) => {
    const job = jobOf(row);
    // A push that needs a new scan is not offered again; any other failed one is.
    return hasUpload(row) && (!job || (job.status === 'error' && !(job as ServerJob).rescan));
  };
  const isSelected = (row: SyncRow) => selectable(row) && (picked[row.book.id] ?? preselected(row));

  // The tabs only change what is shown: picks made in another tab stay and are uploaded too.
  const visibleRows = rows.filter(r => inFilter(r, filter));
  const selectedIds = rows.filter(isSelected).map(r => r.book.id);
  const visibleSelectable = visibleRows.filter(selectable);
  const allSelected = visibleSelectable.length > 0 && visibleSelectable.every(isSelected);
  const counts = Object.fromEntries(FILTERS.map(f => [f.value, rows.filter(r => inFilter(r, f.value)).length])) as Record<
    SyncFilter,
    number
  >;

  const selectedRows = rows.filter(isSelected);
  const toServer = selectedRows.filter(r => isServerRow(r.state)).length;
  const uploadLabel = toServer === 0 ? 'Upload' : toServer === selectedRows.length ? 'Đẩy lên server' : 'Upload / đẩy';

  const toggleAll = () => {
    setPicked(p => ({ ...p, ...Object.fromEntries(visibleSelectable.map(r => [r.book.id, !allSelected])) }));
  };

  const handleFilter = (value: SyncFilter) => {
    setFilter(value);
    listRef.current?.scrollTo({ top: 0 });
  };

  const handleRescan = () => {
    setPicked({});
    setFollowActive(true);
    listRef.current?.scrollTo({ top: 0 });
    setNotice(null);
    runScan();
  };

  const handleUpload = () => setNotice(noticeOf(enqueue(selectedIds)));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70" style={{ animation: 'overlayIn 0.2s ease-out' }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-scan-title"
        className="bg-bg-card border border-border-main rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl"
        style={{ animation: 'slideUp 0.3s ease-out' }}
      >
        <div className="px-5 py-4 border-b border-border-main flex items-center gap-2 bg-bg-hover/30 rounded-t-xl">
          <ScanSearch size={18} className="text-gold" />
          <h2 id="sync-scan-title" className="text-lg font-bold text-text-primary">
            Quét chương mới
          </h2>
        </div>

        <div className="px-5 pt-4 pb-3 flex flex-col gap-3 text-sm text-text-secondary">
          <p>
            So sánh folder trong máy của từng truyện với danh sách chương trên TTC. Truyện chỉ có chương mới được chọn sẵn và
            upload nối tiếp. Truyện có chương cũ khác với TTC không được chọn sẵn: nếu chọn, các chương từ chỗ khác đầu tiên đến
            hết folder sẽ được <strong className="text-text-primary">ghi đè</strong>. Truyện nổi bảng qua server thì chương được đẩy
            lên server, không đăng thẳng lên TTC.
          </p>
          {rows.length > 0 && (
            <div role="group" aria-label="Lọc kết quả quét" className="flex flex-wrap gap-1.5">
              {FILTERS.map(f => (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={filter === f.value}
                  onClick={() => handleFilter(f.value)}
                  className={`px-3 py-1.5 text-xs rounded-lg border transition-all duration-200 cursor-pointer flex items-center gap-1.5 ${
                    filter === f.value
                      ? 'bg-gold/15 border-gold/50 text-gold font-semibold'
                      : 'bg-bg-hover border-border-main text-text-secondary hover:border-border-hover hover:text-text-primary'
                  }`}
                >
                  {f.label}
                  <span className={`tabular-nums font-semibold ${filter === f.value ? '' : f.countClass}`}>{counts[f.value]}</span>
                </button>
              ))}
            </div>
          )}
          {(noFolderCount > 0 || (checking && rows.length > 0)) && (
            <p className="text-xs text-text-dim">
              {checking && rows.length > 0 && `Đang quét ${checkedCount}/${rows.length}...`}
              {checking && rows.length > 0 && noFolderCount > 0 && ' · '}
              {noFolderCount > 0 && `${noFolderCount} truyện chưa chọn folder (bỏ qua)`}
            </p>
          )}
          {checking && rows.length > 0 && (
            <div
              role="progressbar"
              aria-label="Tiến độ quét"
              aria-valuemin={0}
              aria-valuemax={rows.length}
              aria-valuenow={checkedCount}
              className="h-1 rounded-full bg-bg-hover overflow-hidden"
            >
              <div
                className="h-full bg-gold rounded-full transition-[width] duration-300 ease-out"
                style={{ width: `${(checkedCount / rows.length) * 100}%` }}
              />
            </div>
          )}
          {error && (
            <div role="alert" className="p-3 bg-crimson/10 border border-crimson/30 rounded-lg text-crimson break-words">
              {error}
            </div>
          )}
          {notice && (
            <div
              role={notice.ok ? 'status' : 'alert'}
              className={`p-3 border rounded-lg ${notice.ok ? 'bg-jade/10 border-jade/30 text-jade' : 'bg-crimson/10 border-crimson/30 text-crimson'}`}
            >
              {notice.text}
            </div>
          )}
        </div>

        <div
          ref={listRef}
          onWheel={() => setFollowActive(false)}
          onTouchMove={() => setFollowActive(false)}
          className="flex-1 min-h-0 overflow-y-auto px-5"
        >
          {loadingBooks && <div className="py-8 text-center text-text-dim text-sm">Đang tải danh sách truyện...</div>}
          {!loadingBooks && !error && rows.length === 0 && (
            <div className="py-8 text-center text-text-dim text-sm">
              Chưa có truyện nào được chọn folder. Mở Quản lý chương ở một truyện và chọn folder chương của nó.
            </div>
          )}
          {rows.length > 0 && filter !== 'synced' && filter !== 'invalid' && (
            <label className="flex items-center gap-2 py-2 text-xs text-text-secondary border-b border-border-main cursor-pointer select-none">
              <input type="checkbox" checked={allSelected} disabled={visibleSelectable.length === 0} onChange={toggleAll} className="accent-gold" />
              {filter === 'all' ? 'Chọn tất cả truyện cần upload hoặc đẩy' : 'Chọn tất cả truyện trong mục này'}
            </label>
          )}
          {rows.length > 0 && visibleRows.length === 0 && (
            <div className="py-8 text-center text-text-dim text-sm">
              {checking ? 'Chưa có truyện nào ở mục này, đang quét tiếp...' : 'Không có truyện nào ở mục này.'}
            </div>
          )}
          <ul className="divide-y divide-border-main">
            {visibleRows.map(row => {
              const job = jobOf(row);
              const { state } = row;
              const active = state.kind === 'checking';
              return (
                <li
                  key={row.book.id}
                  ref={active ? activeRef : undefined}
                  aria-busy={active}
                  className={`py-2.5 -mx-2 px-2 flex items-start gap-3 rounded-lg transition-colors duration-300 ${
                    active ? 'bg-gold/10 shadow-[inset_2px_0_0_var(--color-gold)]' : ''
                  } ${state.kind === 'waiting' ? 'opacity-60' : ''}`}
                >
                  <input
                    type="checkbox"
                    aria-label={`${hasServerJob(state) ? 'Đẩy lên server' : 'Upload'}: ${row.book.title}`}
                    checked={isSelected(row)}
                    disabled={!selectable(row)}
                    onChange={e => setPicked(p => ({ ...p, [row.book.id]: e.target.checked }))}
                    className="accent-gold mt-1 flex-shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenBook(row.book)}
                      title="Mở trang quản lý chương của truyện"
                      className="block max-w-full text-left text-sm font-medium text-text-primary hover:text-gold transition-colors cursor-pointer truncate"
                    >
                      {row.book.title}
                    </button>
                    <p className="text-xs text-text-dim mt-0.5">{row.book.total_chapters} chương trên TTC</p>
                    {state.kind === 'waiting' && <p className="text-xs text-text-dim mt-0.5">Chờ quét</p>}
                    {active && (
                      <p className="text-xs text-gold mt-0.5 flex items-center gap-1.5">
                        <Loader2 size={12} className="motion-safe:animate-spin" /> Đang đọc folder và danh sách chương trên TTC...
                      </p>
                    )}
                    {state.kind === 'invalid' && (
                      <p className="text-xs text-crimson/90 mt-0.5 break-words" style={{ animation: 'overlayIn 0.3s ease-out' }}>
                        {state.reason}
                      </p>
                    )}
                    {state.kind === 'synced' && (
                      <p className="text-xs text-jade mt-0.5" style={{ animation: 'overlayIn 0.3s ease-out' }}>
                        Đã đồng bộ ({state.localCount} chương trong folder)
                        {state.remoteExtra > 0 && (
                          <span className="text-text-dim"> · TTC có thêm {state.remoteExtra} chương không có trong folder</span>
                        )}
                      </p>
                    )}
                    {state.kind === 'new' && (
                      <p className="text-xs text-gold font-semibold mt-0.5" style={{ animation: 'overlayIn 0.3s ease-out' }}>
                        {state.options.chapters.length} chương mới: chương {state.from}
                        {state.to !== state.from && `–${state.to}`}
                      </p>
                    )}
                    {wasDripping(row) && (
                      <p className="text-xs text-text-dim mt-0.5">
                        Trước đây đăng nhỏ giọt nên không được chọn sẵn: upload ở đây là đăng hết các chương này một lượt
                      </p>
                    )}
                    {state.kind === 'server-new' && (
                      <p className="text-xs text-gold font-semibold mt-0.5" style={{ animation: 'overlayIn 0.3s ease-out' }}>
                        {state.newCount > 0
                          ? `Đẩy lên server: ${state.newCount} chương TTC chưa có`
                          : 'Đẩy lại folder lên server: folder có thay đổi, hoặc server đang báo lỗi truyện này'}
                      </p>
                    )}
                    {state.kind === 'server-busy' && (
                      <p className="text-xs text-text-dim mt-0.5">
                        {job ? 'Server đang xử lý truyện này, quét lại khi xong' : 'Đã xử lý xong, bấm “Quét lại” để kiểm tra'}
                      </p>
                    )}
                    {state.kind === 'server-changed' && (
                      <div className="mt-0.5" style={{ animation: 'overlayIn 0.3s ease-out' }}>
                        <p className="text-xs text-crimson/90 font-semibold">
                          Đẩy lên server:{' '}
                          {[
                            state.overwrite &&
                              `ghi đè chương ${state.overwrite.from}${state.overwrite.to !== state.overwrite.from ? `–${state.overwrite.to}` : ''} trên TTC`,
                            state.shrink &&
                              `server mất ${state.shrink.from - state.shrink.to} chương (folder ${state.shrink.to}, server ${state.shrink.from})`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {state.overwrite && (
                          <p className="text-xs text-text-dim break-words">
                            Folder: “{state.overwrite.local}” · TTC: “{state.overwrite.remote}”
                          </p>
                        )}
                      </div>
                    )}
                    {state.kind === 'changed' && (
                      <div className="mt-0.5" style={{ animation: 'overlayIn 0.3s ease-out' }}>
                        <p className="text-xs text-crimson/90 font-semibold">
                          Khác TTC từ chương {state.fromIndex} · upload sẽ ghi đè chương {state.fromIndex}–{state.toIndex}
                          {state.newCount > 0 && ` (gồm ${state.newCount} chương mới)`}
                        </p>
                        <p className="text-xs text-text-dim break-words">
                          Folder: “{state.firstDiff.local}” · TTC: “{state.firstDiff.remote}”
                        </p>
                      </div>
                    )}
                    {job?.status === 'error' && job.error && <p className="text-xs text-crimson mt-0.5 break-words">{job.error}</p>}
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {job && (
                      <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${JOB_BADGE[job.status].className}`}>
                        {hasServerJob(state) ? SERVER_JOB_LABEL[job.status] : JOB_BADGE[job.status].label}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenBook(row.book)}
                      title="Mở trang quản lý chương của truyện"
                      className="px-2.5 py-1 bg-gold/15 text-gold text-xs font-medium rounded-lg hover:bg-gold/25 transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <ListOrdered size={12} /> Quản lý chương
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="px-5 py-4 border-t border-border-main flex flex-wrap items-center justify-between gap-3 bg-bg-hover/50 rounded-b-xl">
          <button
            type="button"
            onClick={handleRescan}
            disabled={checking}
            className="text-sm text-text-secondary hover:text-gold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            <RefreshCw size={14} className={checking ? 'animate-spin' : ''} /> Quét lại
          </button>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={handleUpload}
              disabled={selectedIds.length === 0}
              className="px-5 py-2 bg-gold text-bg-primary font-bold text-sm rounded-lg hover:bg-gold/90 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            >
              <Upload size={14} /> {uploadLabel} ({selectedIds.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
