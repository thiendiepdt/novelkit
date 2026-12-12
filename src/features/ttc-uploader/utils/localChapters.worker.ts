import * as Comlink from 'comlink';
import type { ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import { parseLocalChapters, type LocalParseOptions } from './localChapters';
import { readManifest, type ReadOptions } from './originals';

const api = {
  /** Chapter 1 as TTC numbers it, or null when the folder has none. Only it crosses back. */
  firstChapter(files: ChapterFile[], opts: LocalParseOptions) {
    return parseLocalChapters(files, opts).find(c => c.index === 1) ?? null;
  },
  /** Every chapter of the folder, numbered as on TTC (for the "Quét chương mới" comparison). */
  allChapters(files: ChapterFile[], opts: LocalParseOptions) {
    return parseLocalChapters(files, opts);
  },
  /** The folder as original chapters, plus its digest. */
  manifest(files: ChapterFile[], opts: ReadOptions) {
    return readManifest(files, opts);
  },
  /** Digest and count only: the text of a long novel does not cross back. */
  manifestInfo(files: ChapterFile[], opts: ReadOptions) {
    const { digest, originals } = readManifest(files, opts);
    return { digest, count: originals.length };
  },
};

export type LocalChaptersWorkerApi = typeof api;

Comlink.expose(api);
