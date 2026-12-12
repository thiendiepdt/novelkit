import { Plus, X } from 'lucide-react';
import { Tooltip } from '@/shared/components';
import { clockText } from '../board/format';
import {
  BOARD_GAP_MINUTES,
  POST_WINDOWS_MAX,
  TURN_GAP_MAX_MINUTES,
  TURN_GAP_MIN_MINUTES,
  checkedWindows,
  dayTimes,
  parseWindows,
  shownTurns,
  suggestWindow,
} from '../board/schedule';
import { CountInput } from './CountInput';

interface ScheduleInputsProps {
  turnGapMinutes: number;
  /** As edited: a window may be too short, see `checkedWindows`. */
  postWindows: string;
  /** Last time the story was on the update board. */
  lastPostAt: number | null;
  /** The next turn as the server gave it; null when these settings are not those it has. */
  nextTurnAt: number | null;
  now: number;
  /** The first batch is not complete: a new chapter goes up at once, not at these hours. */
  firstBatch: { done: number; total: number } | null;
  disabled: boolean;
  /** Id of the text that says why they are disabled. */
  describedBy?: string;
  onChange: (edit: { turnGapMinutes: number } | { postWindows: string }) => void;
}

const TIME = 'px-1.5 py-1 bg-bg-hover border border-border-main rounded text-xs text-text-primary disabled:opacity-50';
const LABEL = 'text-[11px] text-text-dim whitespace-nowrap';

/** One end of a window. Not `type="time"`: that one shows the hours as Windows does, often "07:00 CH". */
function TimeSelect({ label, value, disabled, describedBy, onChange }: { label: string; value: string; disabled: boolean; describedBy?: string; onChange: (time: string) => void }) {
  return (
    <select aria-label={label} aria-describedby={describedBy} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={TIME}>
      {dayTimes(value).map((time) => (
        <option key={time} value={time}>
          {time}
        </option>
      ))}
    </select>
  );
}

/** When the server posts the turns of a story: how far apart, and in which hours of the day. */
export function ScheduleInputs({ turnGapMinutes, postWindows, lastPostAt, nextTurnAt, now, firstBatch, disabled, describedBy, onChange }: ScheduleInputsProps) {
  const hours = Math.floor(turnGapMinutes / 60);
  const minutes = turnGapMinutes % 60;
  /** Only a change of the hours can need this: the box of the minutes refuses fewer than `fewest`. */
  const setGap = (h: number, m: number) =>
    onChange({ turnGapMinutes: Math.min(TURN_GAP_MAX_MINUTES, Math.max(TURN_GAP_MIN_MINUTES, h * 60 + m)) });
  // While "30" is typed the box holds "3": it waits there, and is not turned into another number.
  const fewest = hours === 0 ? TURN_GAP_MIN_MINUTES : 0;
  const rows = postWindows === '' ? [] : postWindows.split(',');
  /** @param text - the window as edited, null to take it away */
  const setRow = (index: number, text: string | null) =>
    onChange({ postWindows: rows.flatMap((row, i) => (i !== index ? [row] : text === null ? [] : [text])).join(',') });

  const checked = checkedWindows(postWindows);
  const turns = checked === null ? [] : shownTurns({ turnGapMinutes, windows: parseWindows(checked)! }, lastPostAt, nextTurnAt, now, 3);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Tooltip content="Hai lượt đăng của truyện này cách nhau ít nhất chừng này" side="top">
          <div role="group" aria-label="Cách nhau" className="flex items-center gap-1.5">
            <span className={LABEL}>Cách nhau</span>
            <CountInput label="Cách nhau (giờ)" value={hours} min={0} max={168} disabled={disabled} describedBy={describedBy} onChange={(h) => setGap(h, minutes)} />
            <span className={LABEL}>giờ</span>
            <CountInput label="Cách nhau (phút)" value={minutes} min={fewest} max={59} disabled={disabled} describedBy={describedBy} onChange={(m) => setGap(hours, m)} />
            <span className={LABEL}>phút</span>
          </div>
        </Tooltip>
        <div role="group" aria-label="Khung giờ" className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className={LABEL}>Khung giờ</span>
          {rows.length === 0 && <span className="text-xs text-text-primary">Cả ngày</span>}
          {rows.map((row, i) => {
            const [from = '', to = ''] = row.split('-');
            return (
              // By place: a window has nothing else that stays the same while it is edited.
              <span key={i} className="flex items-center gap-1">
                <TimeSelect label={`Khung ${i + 1}, từ`} value={from} disabled={disabled} describedBy={describedBy} onChange={(time) => setRow(i, `${time}-${to}`)} />
                <span className={LABEL}>–</span>
                <TimeSelect label={`Khung ${i + 1}, đến`} value={to} disabled={disabled} describedBy={describedBy} onChange={(time) => setRow(i, `${from}-${time}`)} />
                <button
                  type="button"
                  aria-label={`Bỏ khung ${i + 1}`}
                  disabled={disabled}
                  onClick={() => setRow(i, null)}
                  className="p-0.5 text-text-dim hover:text-crimson cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <X size={13} />
                </button>
              </span>
            );
          })}
          {rows.length < POST_WINDOWS_MAX && (
            <button
              type="button"
              disabled={disabled}
              aria-describedby={describedBy}
              onClick={() => onChange({ postWindows: [...rows, suggestWindow(postWindows)].join(',') })}
              className="text-[11px] text-gold hover:underline cursor-pointer flex items-center gap-1 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus size={12} /> Thêm khung giờ
            </button>
          )}
        </div>
      </div>
      {firstBatch && (
        <p className="text-[11px] text-text-secondary">
          TTC mới có {firstBatch.done}/{firstBatch.total} chương của Đợt đầu: chương mới đẩy lên sẽ đăng ngay, chưa theo lịch này.
        </p>
      )}
      {!firstBatch && turns.length > 0 && (
        <p className="text-[11px] text-text-dim">
          Các lượt tới: <span className="text-text-secondary tabular-nums">{turns.map(clockText).join(' · ')}</span>
        </p>
      )}
      {turnGapMinutes < BOARD_GAP_MINUTES && (
        <p className="text-[11px] text-gold">
          Dưới 12 giờ 5 phút thì chương ra nhanh hơn nhưng không nổi bảng nhiều hơn: TTC chỉ tính một lần trong 12 giờ.
        </p>
      )}
    </div>
  );
}
