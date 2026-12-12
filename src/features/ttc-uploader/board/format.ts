import { shortDate, vnClock, vnDayKey } from '../revenue/vnTime';
import { FIELD_LABELS } from './client';
import type { ChapterSyncAnalysis, ComparableChapter } from '../utils/syncCompare';
import type { FolderCheck } from './folderCheck';
import type { StorySettings, StoryStatus, StoryView, UnlockTimer } from './types';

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

/** When the server posts next, `HH:mm dd/MM` in Vietnam time; `—` when it will not. */
export function nextTurnText(story: StoryView, now: number): string {
  const { status, accountStatus, nextTurnAt } = story;
  if (status !== 'running' || accountStatus === 'needs_login' || nextTurnAt === null) return '—';
  return nextTurnAt <= now ? 'Sắp đăng' : `${vnClock(nextTurnAt)} ${shortDate(vnDayKey(nextTurnAt))}`;
}

/** Page of a story on the web site of the server. */
export const storyPage = (story: StoryView) => `https://ttc.vn-converter.org/truyen/${story.id}`;

const TIMER_TEXT: Record<UnlockTimer, string> = { '': 'không', '8h': '8 giờ', '1d': '1 ngày', '3d': '3 ngày', '7d': '7 ngày' };

function valueText(field: keyof StorySettings, value: StorySettings[keyof StorySettings]): string {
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
  const posting = story.status === 'running' && story.accountStatus !== 'needs_login';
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
