// Copied from ttc-uploader/shared/sync/schedule.ts (the update-board server), without its queue of
// the stories of one account. Keep in step with it.

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const DAY_MINUTES = 1440;
/** Hours of the day are those of Vietnam (UTC+7, the same all year). */
const VN_OFFSET_MS = 7 * 3_600_000;

/** 12 hours, in which TTC counts one post on its update board, and 5 minutes. */
export const BOARD_GAP_MINUTES = 725;
export const TURN_GAP_MIN_MINUTES = 5;
export const TURN_GAP_MAX_MINUTES = 10_080;
export const POST_WINDOWS_MAX = 4;
export const POST_WINDOW_MIN_MINUTES = 30;
export const STORY_GAP_DEFAULT_MINUTES = 5;
export const STORY_GAP_MAX_MINUTES = 120;

/** Hours in which a story may be posted, in minutes of the day; `to` not after `from` passes midnight. */
export interface PostWindow {
  from: number;
  to: number;
}

export interface TurnSchedule {
  turnGapMinutes: number;
  windows: readonly PostWindow[];
}

const WINDOW = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

/** `"07:00-10:00,19:00-22:00"` → its windows; `''` is the whole day; null when it cannot be read. */
export function parseWindows(text: string): PostWindow[] | null {
  if (text.trim() === '') return [];
  const windows: PostWindow[] = [];
  for (const part of text.split(',')) {
    const m = WINDOW.exec(part.trim());
    if (m === null) return null;
    windows.push({ from: Number(m[1]) * 60 + Number(m[2]), to: Number(m[3]) * 60 + Number(m[4]) });
  }
  return windows;
}

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** The reverse of `parseWindows`, by opening hour: the same schedule gives the same text. */
export function formatWindows(windows: readonly PostWindow[]): string {
  return [...windows]
    .sort((a, b) => a.from - b.from || a.to - b.to)
    .map((w) => `${clock(w.from)}-${clock(w.to)}`)
    .join(',');
}

/** Length in minutes; 0 when both ends are the same. */
export const windowMinutes = (w: PostWindow): number => (w.to - w.from + DAY_MINUTES) % DAY_MINUTES;

/** Every opening of the windows around `at` (the day before, that day, the day after), as [opens, closes). */
function openings(windows: readonly PostWindow[], at: number): [number, number][] {
  const midnight = Math.floor((at + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;
  return windows.flatMap((w) =>
    [-1, 0, 1].map((day): [number, number] => {
      const start = midnight + day * DAY_MS + w.from * MINUTE_MS;
      return [start, start + windowMinutes(w) * MINUTE_MS];
    }),
  );
}

/** The soonest time from `at` on when a story may be posted: `at` itself in a window, or without any. */
export function nextOpening(windows: readonly PostWindow[], at: number): number {
  if (windows.length === 0) return at;
  return openings(windows, at).reduce(
    (best, [start, end]) => (at < end ? Math.min(best, Math.max(at, start)) : best),
    Infinity,
  );
}

/** Next turn of a story by itself: its last post and the gap (`now` before the first), when a window is open. */
export function ownTurnAt({ turnGapMinutes, windows }: TurnSchedule, lastPostAt: number | null, now: number): number {
  return nextOpening(windows, lastPostAt === null ? now : lastPostAt + turnGapMinutes * MINUTE_MS);
}

/** The next `count` turns, as long as the story waits for no other one. */
export function upcomingTurns(schedule: TurnSchedule, lastPostAt: number | null, now: number, count: number): number[] {
  const turns: number[] = [];
  let at = nextOpening(schedule.windows, Math.max(now, ownTurnAt(schedule, lastPostAt, now)));
  while (turns.length < count) {
    turns.push(at);
    at = ownTurnAt(schedule, at, at);
  }
  return turns;
}

// ─── Only here ───────────────────────────────────────────

/** The text as the server keeps it; null while a window cannot be used: too short, or both ends the same. */
export function checkedWindows(draft: string): string | null {
  const windows = parseWindows(draft);
  return windows === null || windows.some((w) => windowMinutes(w) < POST_WINDOW_MIN_MINUTES) ? null : formatWindows(windows);
}

/** Every half hour of the day to choose from, and `current` when it is another time (set on the web). */
export function dayTimes(current: string): string[] {
  const times = Array.from({ length: 48 }, (_, i) => clock(i * 30));
  return times.includes(current) ? times : [...times, current].sort();
}

/** The next `count` turns to show. `known`: the first one as the server gave it, after other stories. */
export function shownTurns(schedule: TurnSchedule, lastPostAt: number | null, known: number | null, now: number, count: number): number[] {
  if (known === null || known <= now) return upcomingTurns(schedule, lastPostAt, now, count);
  return [known, ...upcomingTurns(schedule, known, known, count - 1)];
}

/**
 * A window to add: the evening, then 12 hours after the last one (two posts on the board every
 * day), then in between.
 */
export function suggestWindow(draft: string): string {
  const windows = parseWindows(draft) ?? [];
  const last = windows.at(-1);
  if (!last) return '19:00-22:00';
  const shifted = (by: number) => ({ from: (last.from + by) % DAY_MINUTES, to: (last.to + by) % DAY_MINUTES });
  const free = [720, 360, 1080].map(shifted).find((w) => !windows.some((x) => x.from === w.from));
  return formatWindows([free ?? last]);
}
