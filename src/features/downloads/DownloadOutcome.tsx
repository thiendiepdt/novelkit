import type { DownloadReport } from '@/shared/types/download';
import { isComplete } from './outcome';

/** Chapters named before "và N chương nữa". */
const SHOWN = 30;

const list = (numbers: number[]) =>
  numbers.slice(0, SHOWN).join(', ') + (numbers.length > SHOWN ? ` và ${numbers.length - SHOWN} chương nữa` : '');

/**
 * What a finished download really brought: which chapters are missing and why, which ones TTC does
 * not have at all, and how often TTC pushed back on the way.
 */
export function DownloadOutcome({ report }: { report: DownloadReport }) {
  const { total, success, missing, setbacks, stopped, absent } = report;
  const reasons = new Map<string, number[]>();
  for (const { reason, chapterNumber } of missing) reasons.set(reason, [...(reasons.get(reason) ?? []), chapterNumber]);
  const pushes = Object.entries(setbacks).sort((a, b) => b[1] - a[1]);

  return (
    <div className="mt-2 flex flex-col gap-1 text-xs">
      <p className={isComplete(report) ? 'text-jade' : 'font-medium text-crimson'}>
        Đã lưu {success}/{total} chương
        {stopped && `. Dừng giữa chừng: ${stopped}`}
      </p>
      {[...reasons].map(([reason, numbers]) => (
        <p key={reason} className="text-text-secondary break-words">
          Thiếu {numbers.length} chương ({reason}): {list(numbers)}
        </p>
      ))}
      {absent.length > 0 && (
        <p className="text-text-dim break-words">Trên TTC không có chương số {list(absent)}, không phải do tải thiếu.</p>
      )}
      {pushes.length > 0 && (
        <p className="text-text-dim break-words">
          TTC từ chối tạm thời {pushes.reduce((sum, [, times]) => sum + times, 0)} lần, app đã chờ rồi tải lại:{' '}
          {pushes.map(([reason, times]) => `${reason} × ${times}`).join(', ')}
        </p>
      )}
    </div>
  );
}
