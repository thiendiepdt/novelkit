import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSettingsContext } from '@/features/settings/context/SettingsContext';
import type { TtcStory } from '../types';
import { createChapterParser, type ChapterParser } from '../utils/chapterParser';
import { parseOptionsFromSettings, type LocalParseOptions } from '../utils/localChapters';
import { buildMeoImport } from './buildImport';
import { describeError, fetchGenres, tokenSource, type TokenSource } from './client';
import { buildMeoCover } from './cover';
import { errorText, readFolderChapters, runMeoImport, type MeoProgress } from './importJob';
import type { MeoDuplicate, MeoGenre, MeoLink } from './types';

export type ResyncState =
  | { kind: 'waiting' }
  | { kind: 'reading' }
  | { kind: 'sending'; progress: MeoProgress }
  /** `created`: the book was gone from the site, so a new draft was imported. */
  | { kind: 'done'; chapters: number; created: boolean }
  | { kind: 'skipped'; reason: string }
  | { kind: 'error'; message: string }
  | { kind: 'stopped' };

export interface ResyncRow {
  story: TtcStory;
  link: MeoLink;
}

/** Why a duplicate needs the user: the single-story modal asks, a bulk run does not. */
export function duplicateReason(matches: readonly MeoDuplicate[], ownBookId: number): string {
  const own = matches.find((m) => m.id === ownBookId);
  if (own && own.chaptersDeleted > 0) {
    return `Sync lại sẽ xoá ${own.chaptersDeleted} chương cuối trên Mèo Truyện (folder ít chương hơn). Sync riêng ở thẻ truyện để xác nhận.`;
  }
  const other = matches.find((m) => m.id !== ownBookId) ?? matches[0];
  return `Trùng với truyện khác trên Mèo Truyện ("${other?.title ?? '?'}"). Sync riêng ở thẻ truyện để chọn.`;
}

interface StoryRun {
  token: string;
  known: MeoGenre[];
  folder: string;
  opts: LocalParseOptions;
  parser: ChapterParser;
  stopped: () => boolean;
  onState: (state: ResyncState) => void;
}

/** One story, as "Mèo Truyện ✓" on its card sends it: saved picks, no model, no question. */
async function resyncStory(story: TtcStory, link: MeoLink, run: StoryRun): Promise<{ state: ResyncState; saved?: MeoLink }> {
  const skipped = (reason: string) => ({ state: { kind: 'skipped', reason } as const });
  if (!run.folder) return skipped('Truyện chưa chọn folder chương.');
  run.onState({ kind: 'reading' });

  let chapters;
  try {
    chapters = await readFolderChapters(run.folder, run.opts, run.parser);
  } catch (e) {
    return skipped(`Không đọc được folder: ${errorText(e)}`);
  }
  if (run.stopped()) return { state: { kind: 'stopped' } };

  // A story without a poster goes without a cover, as from its card; a poster that cannot be
  // made into one is not quietly dropped.
  let cover: { full: string; thumb: string } | null = null;
  if (story.poster) {
    try {
      const made = await buildMeoCover(story.poster);
      cover = { full: made.full, thumb: made.thumb };
    } catch (e) {
      return skipped(`Không lấy được ảnh bìa: ${errorText(e)}`);
    }
  }
  if (run.stopped()) return { state: { kind: 'stopped' } };

  const build = buildMeoImport(story, chapters, { genres: link.genres, editorNote: link.editorNote }, run.known);
  if (build.problems.length > 0) return skipped(build.problems.join(' · '));

  const outcome = await runMeoImport({
    token: run.token,
    build,
    cover,
    ownBookId: link.bookId,
    stopped: run.stopped,
    onProgress: (progress) => run.onState({ kind: 'sending', progress }),
  });
  switch (outcome.kind) {
    case 'done': {
      const saved = outcome.bookId
        ? {
            ...link,
            bookId: outcome.bookId,
            slug: outcome.book?.slug ?? (outcome.bookId === link.bookId ? link.slug : ''),
            chapters: outcome.chapters,
            at: Date.now(),
          }
        : undefined;
      return { state: { kind: 'done', chapters: outcome.chapters, created: !outcome.overwrote }, saved };
    }
    case 'duplicate':
      return skipped(duplicateReason(outcome.matches, link.bookId));
    case 'refused':
      return { state: { kind: 'error', message: describeError(outcome.error) } };
    case 'failed':
      return {
        state: { kind: 'error', message: `${describeError(outcome.error)} (phiên nạp chưa chốt, truyện trên Mèo Truyện giữ nguyên)` },
      };
    case 'stopped':
      return { state: { kind: 'stopped' } };
  }
}

/**
 * "Sync lại Mèo Truyện": the stories of this account that were imported before, picked by the
 * user, sent again one after another. A story that would need a question (chapters to delete,
 * another book) is skipped with the reason; one that fails does not stop the others.
 */
export function useMeoResync(books: readonly TtcStory[], links: Readonly<Record<number, MeoLink>>, saveLink: (ttcId: number, link: MeoLink) => void) {
  const { globalSettings, bookSettings, getSettingsForBook } = useSettingsContext();
  const token = globalSettings.meoTruyen.token;

  const [tokenFrom, setTokenFrom] = useState<TokenSource | null>(null);
  useEffect(() => {
    tokenSource(token).then(setTokenFrom, () => setTokenFrom(null));
  }, [token]);

  const rows = useMemo<ResyncRow[]>(() => books.flatMap((story) => (links[story.id] ? [{ story, link: links[story.id] }] : [])), [books, links]);

  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const [states, setStates] = useState<Record<number, ResyncState>>({});
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const stopRef = useRef(false);
  const runningRef = useRef(false);
  useEffect(
    () => () => {
      // Closing the list stops the run: an unfinished job leaves the book as it was.
      stopRef.current = true;
    },
    [],
  );

  const toggle = useCallback((id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const setMany = useCallback((ids: readonly number[], on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const run = useCallback(async () => {
    const queue = rows.filter((r) => selected.has(r.story.id));
    if (queue.length === 0 || runningRef.current) return;
    runningRef.current = true;
    stopRef.current = false;
    const stopped = () => stopRef.current;
    setRunning(true);
    setRunError(null);
    setStates(Object.fromEntries(queue.map((r) => [r.story.id, { kind: 'waiting' } as ResyncState])));

    const parser = createChapterParser();
    try {
      let known: MeoGenre[];
      try {
        known = await fetchGenres();
      } catch (e) {
        setRunError(`Không tải được thể loại của Mèo Truyện: ${describeError(e)}`);
        setStates({});
        return;
      }
      for (const { story, link } of queue) {
        if (stopped()) break;
        const setState = (state: ResyncState) => setStates((prev) => ({ ...prev, [story.id]: state }));
        const { state, saved } = await resyncStory(story, link, {
          token,
          known,
          folder: bookSettings[story.id]?.ttcUploader?.folderPath || '',
          // The 500-word rule is TTC's; Mèo Truyện keeps every chapter.
          opts: { ...parseOptionsFromSettings(getSettingsForBook(story.id)), skipShortChapters: false },
          parser,
          stopped,
          onState: setState,
        });
        if (saved) saveLink(story.id, saved);
        setState(state);
      }
      // Stories the run did not reach go back to plain rows.
      if (stopped()) {
        setStates((prev) => Object.fromEntries(Object.entries(prev).filter(([, s]) => s.kind !== 'waiting')));
      }
    } finally {
      parser.dispose();
      runningRef.current = false;
      setRunning(false);
    }
  }, [rows, selected, token, bookSettings, getSettingsForBook, saveLink]);

  const stop = useCallback(() => {
    stopRef.current = true;
  }, []);

  return { tokenSource: tokenFrom, rows, selected, toggle, setMany, states, running, runError, run, stop };
}
