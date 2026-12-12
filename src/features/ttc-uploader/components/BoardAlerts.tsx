import { AlertTriangle } from 'lucide-react';
import { useBoard } from '../board';

interface BoardAlertsProps {
  /** Open the TTC login, for an account the server cannot use any more. */
  onRelogin: () => void;
  /** Open a story the server stopped posting. */
  onOpenBook: (bookId: number) => void;
}

const ACTION =
  'text-xs font-bold bg-crimson text-white px-3 py-1.5 rounded-lg hover:bg-crimson/90 cursor-pointer whitespace-nowrap';

/** What the update-board server needs from the user: a TTC login, or a look at a story it stopped. */
export function BoardAlerts({ onRelogin, onOpenBook }: BoardAlertsProps) {
  const alerts = useBoard().snapshot?.alerts ?? [];
  if (alerts.length === 0) return null;

  return (
    <>
      {alerts.map((alert) => (
        <div
          key={alert.key}
          className="bg-crimson/10 border border-crimson/30 rounded-lg p-3 mb-3 text-sm text-crimson flex items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-semibold">{alert.title}</p>
              <p className="break-words">{alert.body}</p>
            </div>
          </div>
          {alert.bookId !== undefined ? (
            <button type="button" onClick={() => onOpenBook(alert.bookId!)} className={ACTION}>
              Mở truyện
            </button>
          ) : (
            <button type="button" onClick={onRelogin} className={ACTION}>
              Đăng nhập lại
            </button>
          )}
        </div>
      ))}
    </>
  );
}
