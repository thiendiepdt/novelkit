import { AlertTriangle } from 'lucide-react';
import { useBoard } from '../board';

interface BoardAlertsProps {
  /** Username of the active TTC account: only its stories can be opened here. */
  account: string;
  /** Id of the story being looked up to open it: its button waits, those of the others do not. */
  opening?: number | null;
  /** Open the TTC login, for an account the server cannot use any more. */
  onRelogin: () => void;
  /** Open a story the server stopped posting. */
  onOpenBook: (bookId: number) => void;
}

const ACTION =
  'text-xs font-bold bg-crimson text-white px-3 py-1.5 rounded-lg hover:bg-crimson/90 cursor-pointer whitespace-nowrap';

/** What the update-board server needs from the user: a TTC login, or a look at a story it stopped. */
export function BoardAlerts({ account, opening = null, onRelogin, onOpenBook }: BoardAlertsProps) {
  const { snapshot } = useBoard();
  const alerts = snapshot?.alerts ?? [];
  if (alerts.length === 0) return null;

  return (
    <div className="max-h-44 overflow-y-auto mb-3 flex flex-col gap-2 pr-1">
      {alerts.map((alert) => {
        const owner = alert.bookId === undefined ? undefined : snapshot?.stories.find((s) => s.ttcBookId === alert.bookId)?.account;
        // Another account's list is not the one on screen: its story cannot be opened from here.
        const foreign = owner !== undefined && owner !== account;
        return (
        <div
          key={alert.key}
          className="bg-crimson/10 border border-crimson/30 rounded-lg p-3 text-sm text-crimson flex items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-semibold">{alert.title}</p>
              <p className="break-words">{alert.body}</p>
            </div>
          </div>
          {alert.bookId !== undefined ? (
            <div className="flex items-center gap-2 shrink-0">
              {foreign && <span className="text-[11px] text-purple truncate max-w-32">@{owner}</span>}
              <button
                type="button"
                disabled={foreign || opening === alert.bookId}
                title={foreign ? `Truyện của tài khoản ${owner}` : undefined}
                onClick={() => onOpenBook(alert.bookId!)}
                className={`${ACTION} disabled:opacity-50 disabled:cursor-default`}
              >
                {opening === alert.bookId ? 'Đang mở...' : 'Mở truyện'}
              </button>
            </div>
          ) : (
            <button type="button" onClick={onRelogin} className={ACTION}>
              Đăng nhập lại
            </button>
          )}
        </div>
        );
      })}
    </div>
  );
}
