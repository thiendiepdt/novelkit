import { useEffect, useRef, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { notifyUser } from '@/shared/utils/notify';
import { useBoard } from '../board';
import { dismissEndedDrips, endedDripProgress, loadEndedDrips } from '../utils/endedDrips';

interface EndedDripNoticeProps {
  /** Username of the active TTC account: only its stories can be opened here. */
  account: string;
  /** Id of the story being looked up to open it: its button waits, those of the others do not. */
  opening?: number | null;
  onOpenBook: (bookId: number, title: string) => void;
}

/**
 * After the update that removed "Nổi trên bảng cập nhật": the stories this machine was posting bit
 * by bit, which nobody posts any more. Above the book list until dismissed.
 */
export function EndedDripNotice({ account, opening = null, onOpenBook }: EndedDripNoticeProps) {
  const { engine } = useBoard();
  const [drips, setDrips] = useState(loadEndedDrips);
  if (drips.length === 0) return null;
  const onServer = (bookId: number) => (engine?.lockReason(bookId) ?? null) !== null;
  const stopped = drips.filter((drip) => !onServer(drip.bookId)).length;

  return (
    <div className="bg-gold/10 border border-gold/30 rounded-lg p-3 mb-3 text-sm flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          <TrendingUp size={16} className="shrink-0 mt-0.5 text-gold" />
          <div className="min-w-0">
            <p className="font-semibold text-gold">NovelKit không còn tự đăng nhỏ giọt từ máy này</p>
            <p className="text-text-secondary">
              {stopped === 0
                ? 'Các truyện dưới đây đều đã qua server. Bấm “Đã hiểu” để ẩn thông báo này.'
                : `${stopped} truyện dưới đây không còn tự đăng chương. Muốn nổi bảng tiếp: mở truyện, chọn “Nổi bảng qua server” rồi bấm “Đưa lên server” (cần API key, nhập ở Cài đặt → Server nổi bảng). Còn “Đăng ngay” và “Quét chương mới” đăng hết phần còn lại một lượt.`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            dismissEndedDrips();
            setDrips([]);
          }}
          className="text-xs font-bold bg-gold text-bg-primary px-3 py-1.5 rounded-lg hover:bg-gold/90 transition-colors cursor-pointer whitespace-nowrap"
        >
          Đã hiểu
        </button>
      </div>
      <ul className="max-h-36 overflow-y-auto flex flex-col gap-1 pr-1">
        {drips.map((drip) => {
          const foreign = drip.account !== account;
          return (
            <li key={drip.bookId} className="flex items-center gap-2 text-xs text-text-secondary">
              <span className="truncate min-w-0 flex-1" title={drip.bookTitle}>
                <span className="text-text-primary font-medium">{drip.bookTitle}</span> · {endedDripProgress(drip)}
              </span>
              {foreign && <span className="text-[11px] text-purple truncate max-w-32">@{drip.account}</span>}
              {onServer(drip.bookId) && <span className="text-jade whitespace-nowrap">Đã qua server</span>}
              <button
                type="button"
                disabled={foreign || opening === drip.bookId}
                title={foreign ? `Truyện của tài khoản ${drip.account}` : undefined}
                onClick={() => onOpenBook(drip.bookId, drip.bookTitle)}
                className="px-2 py-1 rounded border border-gold/40 text-gold hover:bg-gold/10 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-default"
              >
                {opening === drip.bookId ? 'Đang mở...' : 'Mở truyện'}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The same news as a desktop notification, once per start of the app until the notice is
 * dismissed: the app may be open for days without anyone looking at the uploader page.
 */
export function EndedDripReminder() {
  const { engine } = useBoard();
  const told = useRef(false);
  useEffect(() => {
    if (told.current) return;
    told.current = true;
    // The engine knows its stories from the last run, before it asks the server.
    const count = loadEndedDrips().filter((drip) => (engine?.lockReason(drip.bookId) ?? null) === null).length;
    if (count > 0) {
      void notifyUser('NovelKit không còn tự đăng nhỏ giọt', `${count} truyện đã ngừng tự đăng chương. Mở TTC Uploader để xem danh sách.`);
    }
  }, [engine]);
  return null;
}
