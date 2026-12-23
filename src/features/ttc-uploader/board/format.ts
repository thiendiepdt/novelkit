import { shortDate, vnClock, vnDayKey } from '../revenue/vnTime';
import { FIELD_LABELS } from './client';
import type { ChapterSyncAnalysis, ComparableChapter } from '../utils/syncCompare';
import type { FolderCheck } from './folderCheck';
import { parseWindows, upcomingTurns } from './schedule';
import type { HistoryEntry, StorySettings, StoryStatus, StoryView, UnlockTimer } from './types';

const CALM = 'border-border-main bg-bg-hover text-text-secondary';
const WRONG = 'border-crimson/40 bg-crimson/10 text-crimson';

const STATUS: Record<StoryStatus, { text: string; className: string }> = {
  running: { text: 'Đang chạy', className: 'border-jade/40 bg-jade/10 text-jade' },
  paused: { text: 'Tạm dừng', className: CALM },
  error: { text: 'Lỗi', className: WRONG },
  caught_up: { text: 'Hết chương', className: CALM },
};

/** Badge of a story on the server. Without a TTC login nothing is posted, whatever its own status. */
export function boardStatus(story: StoryView): { text: string; className: string } {
  return story.accountStatus === 'needs_login' ? { text: 'Cần đăng nhập lại', className: WRONG } : STATUS[story.status];
}

/** The server posts this story when its time comes. */
export const isPosting = (story: StoryView) => story.status === 'running' && story.accountStatus !== 'needs_login';

/** `HH:mm dd/MM` in Vietnam time. */
export const clockText = (ts: number) => `${vnClock(ts)} ${shortDate(vnDayKey(ts))}`;

/** When the server posts next, `HH:mm dd/MM` in Vietnam time; `—` when it will not. */
export function nextTurnText(story: StoryView, now: number): string {
  const { nextTurnAt } = story;
  if (!isPosting(story) || nextTurnAt === null) return '—';
  return nextTurnAt <= now ? 'Sắp đăng' : clockText(nextTurnAt);
}

/** Other stories of the account push the next turn of this one to its next hours (`StoryView.crowded`). */
export const CROWDED_TEXT = 'khung giờ này không đủ chỗ, chờ khung sau';

/** Turns looked at one by one; a longer wait goes on at their pace. */
const TURNS_AHEAD = 60;

/** About how long until `turns` more turns are over: "12 giờ", "15 ngày". */
function timeLeft({ turnGapMinutes, postWindows }: StorySettings, turns: number, now: number): string {
  const ahead = Math.min(turns, TURNS_AHEAD);
  const times = upcomingTurns({ turnGapMinutes, windows: parseWindows(postWindows) ?? [] }, null, now, ahead + 1);
  const minutes = ((times[ahead] - times[0]) / ahead / 60_000) * turns;
  if (minutes < 60) return `${Math.round(minutes)} phút`;
  return minutes < 24 * 60 ? `${Math.round(minutes / 60)} giờ` : `${Math.round(minutes / 60 / 24)} ngày`;
}

/** Where a story stands, in one line under its progress bar. */
export function describeStory(story: StoryView, now: number): string {
  const { originalsOnTtc: done, originalsTotal: total, partsSkipped, lastBoardPostAt, settings } = story;
  const batch = Math.min(settings.initialBatch, total);
  const parts: string[] = [];
  if (total === 0) parts.push('Server chưa có chương nào');
  else if (done >= total) parts.push('Đã đăng hết, chờ chương mới');
  else if (isPosting(story) && done < batch) parts.push(`Đang đăng đợt đầu ${batch} chương gốc`);
  else {
    parts.push(`Còn ${total - done} chương gốc`);
    if (isPosting(story)) {
      // Chapters left out as too short take no turn; which ones are still ahead is not known, so
      // they count as evenly spread over the story.
      const posted = ((total - done) * (total - partsSkipped)) / total;
      parts.push(`khoảng ${timeLeft(settings, Math.max(1, Math.ceil(posted / settings.perTurn)), now)} nữa là hết`);
      if (story.nextTurnAt !== null) parts.push(`lượt kế: ${nextTurnText(story, now)}`);
      if (story.crowded) parts.push(CROWDED_TEXT);
    }
  }
  if (lastBoardPostAt !== null) parts.push(`gần nhất: ${clockText(lastBoardPostAt)}`);
  return parts.join(' · ');
}

const KIND_TEXT: Record<HistoryEntry['kind'], string> = { initial: 'Đợt đầu', turn: 'Lượt đăng', resync: 'Ghi đè' };

/** What one post was: "Lượt đăng: chương 53–54". */
export function historyText({ kind, from, to }: HistoryEntry): string {
  return `${KIND_TEXT[kind]}: chương ${from === to ? from : `${from}–${to}`}`;
}

/** Page of a story on the web site of the server. */
export const storyPage = (story: StoryView) => `https://ttc.vn-converter.org/truyen/${story.id}`;

const TIMER_TEXT: Record<UnlockTimer, string> = { '': 'không', '8h': '8 giờ', '1d': '1 ngày', '3d': '3 ngày', '7d': '7 ngày' };

/** "12 giờ 5 phút", "3 giờ", "45 phút". */
export function gapText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours > 0 && `${hours} giờ`, (rest > 0 || hours === 0) && `${rest} phút`].filter(Boolean).join(' ');
}

/** "07:00–10:00, 19:00–22:00", or "cả ngày". */
export const windowsText = (postWindows: string) =>
  postWindows === '' ? 'cả ngày' : postWindows.replaceAll('-', '–').replaceAll(',', ', ');

function valueText(field: keyof StorySettings, value: StorySettings[keyof StorySettings]): string {
  if (field === 'turnGapMinutes') return gapText(value as number);
  if (field === 'postWindows') return windowsText(value as string);
  if (typeof value === 'boolean') return value ? 'bật' : 'tắt';
  return field === 'unlockTimer' ? TIMER_TEXT[value as UnlockTimer] : String(value);
}

/** "Max 1700 → 1500 · Mỗi lượt 1 → 2": the edits of `diffSettings`, with the labels of the toolbar. */
export function describeChanges(base: StorySettings, changes: Partial<StorySettings>): string {
  return (Object.keys(changes) as (keyof StorySettings)[])
    .map((field) => `${FIELD_LABELS[field]} ${valueText(field, base[field])} → ${valueText(field, changes[field]!)}`)
    .join(' · ');
}

/** Outcome of a push. `sent` counts the texts the server lacked, `total` all the chapters it has now. */
export function pushedText({ sent, total }: { sent: number; total: number }): string {
  const news = sent > 0 ? `Đã đẩy ${sent} chương có nội dung mới` : 'Không có chương nào có nội dung mới';
  return `${news}, server đang giữ ${total} chương gốc`;
}

/** What the differences between the server's chapters and TTC's mean: what the server does next, or why it does not. */
export function comparisonText(
  story: StoryView,
  { rows, firstChangedIndex: from, changedCount, newCount, maxLocalIndex, remoteExtra }: ChapterSyncAnalysis<ComparableChapter>,
): string {
  const posting = isPosting(story);
  const idle = `Truyện đang “${boardStatus(story).text}” nên server chưa`;
  /** Last chapter that both have: an overwrite of the server ends there. */
  const to = maxLocalIndex - newCount;
  const extra = remoteExtra > 0 ? ` TTC có thêm ${remoteExtra} chương không có trên server.` : '';
  if (from !== null) {
    const next = posting ? `Lần chạy tới, server ghi đè chương ${from === to ? from : `${from}–${to}`} trên TTC.` : `${idle} ghi đè.`;
    return `${changedCount} chương khác nhau, bắt đầu từ chương ${from}. ${next}${extra}`;
  }
  if (newCount > 0) {
    const next = posting ? `Server đăng tiếp từ chương ${to + 1}.` : `${idle} đăng tiếp.`;
    const done = newCount < rows.length ? 'Chương đã lên đều khớp, còn' : 'Cả';
    return `${done} ${newCount} chương chưa lên TTC. ${next}`;
  }
  return `TTC khớp hết với server.${extra}`;
}

/** What pushing a checked folder would destroy, for the user to agree to; empty when nothing. */
export function riskTexts({ overwrite, shrink }: Pick<Extract<FolderCheck, { kind: 'ready' }>, 'overwrite' | 'shrink'>): string[] {
  const texts: string[] = [];
  if (overwrite) {
    const { from, to } = overwrite;
    texts.push(`Chương ${from === to ? from : `${from}–${to}`} trên TTC khác với folder và sẽ bị ghi đè`);
  }
  if (shrink) texts.push(`Folder chỉ có ${shrink.to} chương, server đang giữ ${shrink.from}`);
  return texts;
}
