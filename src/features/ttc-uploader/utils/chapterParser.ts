import * as Comlink from 'comlink';
import type { ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import type { ParsedChapter } from '../types';
import type { LocalParseOptions } from './localChapters';
import type { FolderManifest, ReadOptions } from './originals';
import type { LocalChaptersWorkerApi } from './localChapters.worker';
import LocalChaptersWorker from './localChapters.worker?worker';

export interface ChapterParser {
  firstChapter: (files: ChapterFile[], opts: LocalParseOptions) => Promise<ParsedChapter | null>;
  allChapters: (files: ChapterFile[], opts: LocalParseOptions) => Promise<ParsedChapter[]>;
  manifest: (files: ChapterFile[], opts: ReadOptions) => Promise<FolderManifest>;
  /** Digest and count only: the text of a long novel does not cross back. */
  manifestInfo: (files: ChapterFile[], opts: ReadOptions) => Promise<{ digest: string; count: number }>;
  dispose: () => void;
}

/**
 * Folder parsing in a Web Worker: splitting a long novel takes about a second,
 * which froze the UI when done for story after story on the main thread.
 */
export function createChapterParser(): ChapterParser {
  const worker = new LocalChaptersWorker();
  const api = Comlink.wrap<LocalChaptersWorkerApi>(worker);
  return {
    firstChapter: (files, opts) => api.firstChapter(files, opts),
    allChapters: (files, opts) => api.allChapters(files, opts),
    manifest: (files, opts) => api.manifest(files, opts),
    manifestInfo: (files, opts) => api.manifestInfo(files, opts),
    dispose: () => worker.terminate(),
  };
}
