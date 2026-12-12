import { useEffect } from 'react';
import type { BoardEngine } from './boardEngine';

/** How often the server is asked while the page of one of its stories is open. */
export const OPEN_STORY_REFRESH_MS = 60_000;

/**
 * Follow the server closely while the user looks at a story it has: right after a launch it posts
 * chapters every few minutes, and the 10 minutes of the engine would show 0/N all along. Asks
 * nothing while the window is hidden.
 *
 * @param locked - a story locked by the server side is open
 */
export function useOpenStoryRefresh(engine: BoardEngine | null, locked: boolean) {
  useEffect(() => {
    if (!engine || !locked) return;
    const timer = setInterval(() => {
      if (!document.hidden) void engine.refresh();
    }, OPEN_STORY_REFRESH_MS);
    return () => clearInterval(timer);
  }, [engine, locked]);
}
