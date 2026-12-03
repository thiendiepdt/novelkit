import { invoke } from '@tauri-apps/api/core';
import type { ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import type { ParsedChapter } from '../types';
import type { ChapterParser } from '../utils/chapterParser';
import type { LocalParseOptions } from '../utils/localChapters';
import type { MeoBuild } from './buildImport';
import { alreadyFinalized, duplicatesOf, finalizeImport, openImport, retriable, sendChapters } from './client';
import { chapterBatches } from './rules';
import type { MeoDuplicate, MeoImportResult } from './types';

const ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;

export const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : typeof e === 'string' ? e : 'Lỗi không rõ.');

/** A story's folder, split with that story's settings (same parser as the chapter page). */
export async function readFolderChapters(folder: string, opts: LocalParseOptions, parser: ChapterParser): Promise<ParsedChapter[]> {
  const files = await invoke<ChapterFile[]>('ttc_read_folder_files', { folderPath: folder });
  return parser.allChapters(files, opts);
}

export interface MeoProgress {
  step: 'open' | 'send' | 'finalize';
  sent: number;
  total: number;
}

export type MeoImportOutcome =
  /** `book` is null when an earlier attempt finalized and only its reply was lost. */
  | { kind: 'done'; book: MeoImportResult | null; bookId: number | undefined; overwrote: boolean; chapters: number }
  /** The site found the book already there and nothing was sent: the caller decides. */
  | { kind: 'duplicate'; matches: MeoDuplicate[] }
  /** The import could not be opened: nothing changed on the site. */
  | { kind: 'refused'; error: unknown }
  /** Failed after opening: the job was not finalized, so the book on the site is as it was. */
  | { kind: 'failed'; error: unknown }
  | { kind: 'stopped' };

export interface MeoImportRun {
  token: string;
  build: MeoBuild;
  cover: { full: string; thumb: string } | null;
  /** The book this story was imported as: updated without asking when that loses nothing. */
  ownBookId?: number;
  /** Update this book (the user picked it among the duplicates). */
  overwriteBookId?: number;
  stopped: () => boolean;
  onProgress: (progress: MeoProgress) => void;
}

async function withRetries<T>(run: () => Promise<T>, stopped: () => boolean): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (e) {
      if (attempt >= ATTEMPTS || !retriable(e) || stopped()) throw e;
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    }
  }
}

/**
 * One import job: open (a duplicate that is the story's own book, with no chapter to delete,
 * is opened again as an update of it), send the chapters in batches, finalize. Used by the
 * single-story modal and by the bulk re-sync.
 */
export async function runMeoImport(run: MeoImportRun): Promise<MeoImportOutcome> {
  const { token, build, cover, ownBookId, stopped, onProgress } = run;
  const total = build.texts.length;
  onProgress({ step: 'open', sent: 0, total });

  let target = run.overwriteBookId;
  let jobId: string | null = null;
  while (jobId === null) {
    const input = { ...build.open, cover, ...(target ? { overwriteBookId: target } : {}) };
    try {
      jobId = (await openImport(token, input)).jobId;
    } catch (e) {
      if (stopped()) return { kind: 'stopped' };
      const matches = duplicatesOf(e);
      const own = matches && ownBookId !== undefined ? matches.find((m) => m.id === ownBookId) : undefined;
      if (own && own.chaptersDeleted === 0 && target === undefined) {
        target = own.id;
        continue;
      }
      return matches ? { kind: 'duplicate', matches } : { kind: 'refused', error: e };
    }
  }
  const opened = jobId;
  onProgress({ step: 'send', sent: 0, total });

  try {
    const byNumber = new Map(build.texts.map((t) => [t.number, t]));
    let sent = 0;
    for (const batch of chapterBatches(build.texts)) {
      if (stopped()) return { kind: 'stopped' };
      const body = batch.map((n) => ({ number: n, text: byNumber.get(n)!.text }));
      await withRetries(() => sendChapters(token, opened, body), stopped);
      sent += batch.length;
      if (!stopped()) onProgress({ step: 'send', sent, total });
    }
    if (stopped()) return { kind: 'stopped' };
    onProgress({ step: 'finalize', sent, total });
    let book: MeoImportResult | null;
    try {
      book = await withRetries(() => finalizeImport(token, opened), stopped);
    } catch (e) {
      if (!alreadyFinalized(e)) throw e;
      book = null;
    }
    return { kind: 'done', book, bookId: book?.id ?? target, overwrote: !!target, chapters: total };
  } catch (e) {
    return stopped() ? { kind: 'stopped' } : { kind: 'failed', error: e };
  }
}
