/**
 * Reads a folder as ORIGINAL chapters (not yet split by word count), in the order the TTC uploader
 * server uses. This is the source of `readOriginals` and `naturalTitleSort`: the ttc-uploader repo
 * has a copy (`shared/split/originals.ts`), to be changed with it, since both sides must produce
 * the same list of chapters or chapters on TTC get overwritten.
 */
import { splitFilesByFirstLine, splitMultipleChapters, type ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import type { LocalParseOptions } from './localChapters';

export type SourceMode = 'headings' | 'files';

/** One chapter of the folder, not split by word count. */
export interface Original {
  /** 1-based position in the folder BEFORE sorting by name: `splitFromChapter` is compared with it. */
  splitOrdinal: number;
  title: string;
  /**
   * Paragraphs joined by `'\n\n'`, without the title; empty when the chapter has only a title.
   * Always what `formatText` makes of it, or the server refuses it.
   */
  content: string;
}

export type ReadOptions = Pick<LocalParseOptions, 'localSortMode' | 'fileFirstLineTitle'>;

export interface FolderManifest {
  sourceMode: SourceMode;
  originals: Original[];
  digest: string;
}

/**
 * Natural sort comparator for chapter titles.
 * Extracts leading number from "Chương X" pattern for numeric comparison,
 * falls back to locale string comparison for non-numeric titles.
 */
export function naturalTitleSort(a: { title: string }, b: { title: string }): number {
  const numRegex = /chương\s+(\d+)/i;
  const matchA = a.title.match(numRegex);
  const matchB = b.title.match(numRegex);
  if (matchA && matchB) {
    const numA = parseInt(matchA[1], 10);
    const numB = parseInt(matchB[1], 10);
    if (numA !== numB) return numA - numB;
    // Same chapter number — compare full title numerically so part suffixes
    // like "(2/12)" sort before "(10/12)" instead of lexicographically.
    return a.title.localeCompare(b.title, 'vi', { numeric: true });
  }
  // Chapters with numbers come first
  if (matchA) return -1;
  if (matchB) return 1;
  return a.title.localeCompare(b.title, 'vi', { numeric: true });
}

/**
 * Reads the folder into original chapters: runs the real splitter with splitting off (`maxWords`
 * unbounded, no merging), so every part it returns is a whole chapter. Name mode sorts the ORIGINAL
 * chapters by title.
 */
export function readOriginals(files: ChapterFile[], opts: ReadOptions): Omit<FolderManifest, 'digest'> {
  const sourceMode: SourceMode = opts.localSortMode === 'file' && opts.fileFirstLineTitle ? 'files' : 'headings';
  const parts =
    sourceMode === 'files'
      ? splitFilesByFirstLine(files, Number.MAX_SAFE_INTEGER, true, 0, 0).parts
      : splitMultipleChapters(files.map(f => f.text).join('\n\n'), Number.MAX_SAFE_INTEGER, true, 0, 0).parts;

  // `formatText` keeps a paragraph's leading U+3000 and NBSP (the indent of Chinese novel files),
  // except at the very start of the text it is given: there its final `trim` takes them. The splitter
  // gave it whole files, the server gives it one chapter.
  const originals: Original[] = parts.map((part, i) => ({ splitOrdinal: i + 1, title: part.title, content: part.content.trimStart() }));
  // Array.prototype.sort is stable (ES2019): chapters with the same title keep their folder order.
  if (opts.localSortMode === 'name') originals.sort(naturalTitleSort);
  return { sourceMode, originals };
}

/**
 * cyrb53: a fast 53-bit non-cryptographic hash. It only tells "did the folder change since the last
 * push"; the hash sent to the server is computed in Rust, never this one.
 */
function cyrb53(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

function digestOf(m: Omit<FolderManifest, 'digest'>): string {
  const fields: string[] = [m.sourceMode];
  for (const o of m.originals) fields.push(String(o.splitOrdinal), o.title, o.content);
  return cyrb53(fields.join('\u0000'));
}

/** `readOriginals` plus a digest of what it returned. */
export function readManifest(files: ChapterFile[], opts: ReadOptions): FolderManifest {
  const read = readOriginals(files, opts);
  return { ...read, digest: digestOf(read) };
}
