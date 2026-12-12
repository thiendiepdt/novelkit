/** The server posts a story once every this many hours. */
export const TURN_HOURS = 12;

export interface PacePost {
  /** Hours after the story was put on the server. */
  hours: number;
  from: number;
  to: number;
}

export interface Pace {
  /** Original chapters that go up at once. */
  first: number;
  /** Turns after that, until every chapter is up. */
  turns: number;
  /** Days until the last one. */
  days: number;
  /** The first posts, to show. */
  posts: PacePost[];
}

/**
 * How the server spreads a story out, in original chapters: the first batch at once, then `perTurn`
 * every 12 hours. Without a first batch, the first turn comes right away.
 */
export function boardPace(total: number, initialBatch: number, perTurn: number, shown = 4): Pace {
  const first = Math.min(total, initialBatch > 0 ? initialBatch : perTurn);
  const turns = Math.ceil((total - first) / perTurn);
  const posts: PacePost[] = first > 0 ? [{ hours: 0, from: 1, to: first }] : [];
  for (let i = 1; i <= turns && posts.length < shown; i++) {
    posts.push({ hours: i * TURN_HOURS, from: first + (i - 1) * perTurn + 1, to: Math.min(total, first + i * perTurn) });
  }
  return { first, turns, days: (turns * TURN_HOURS) / 24, posts };
}
