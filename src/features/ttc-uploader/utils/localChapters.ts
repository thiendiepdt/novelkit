import { splitMultipleChapters, splitFilesByFirstLine, type ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import type { AppSettings } from '@/features/settings/types';
import { SHORT_CHAPTER_WORDS } from '../constants';
import type { ParsedChapter, SkippedChapter } from '../types';
import { naturalTitleSort } from './originals';

/** The per-book settings that decide how a local folder becomes numbered chapters. */
export interface LocalParseOptions {
  enableSplit: boolean;
  maxWords: number;
  minWords: number;
  roundUp: boolean;
  splitFromChapter: number;
  localSortMode: AppSettings['ttcUploader']['localSortMode'];
  fileFirstLineTitle: boolean;
  skipChapters: number;
  skipShortChapters: boolean;
}

export interface ChapterPriceOptions {
  chapterPrice: number;
  vipFromChapter: number;
  vipMinWords: number;
}

export function parseOptionsFromSettings(settings: AppSettings): LocalParseOptions {
  const { enableSplit, splitFromChapter, localSortMode, fileFirstLineTitle, skipChapters, skipShortChapters } = settings.ttcUploader;
  const { maxWords, minWords, roundUp } = settings.splitter;
  return { enableSplit, maxWords, minWords, roundUp, splitFromChapter, localSortMode, fileFirstLineTitle, skipChapters, skipShortChapters };
}

export interface LocalFolder {
  /** What goes to TTC, numbered as it will be there. */
  chapters: ParsedChapter[];
  /** Whole chapters left out for being too short, in folder order. */
  skipped: SkippedChapter[];
}

/** Turn the .txt files of a folder into chapters numbered as they will be on TTC. */
export function parseLocalChapters(files: ChapterFile[], opts: LocalParseOptions): ParsedChapter[] {
  return parseLocalFolder(files, opts).chapters;
}

/** parseLocalChapters, plus the chapters it left out. */
export function parseLocalFolder(files: ChapterFile[], opts: LocalParseOptions): LocalFolder {
  if (files.length === 0) return { chapters: [], skipped: [] };

  const skip = opts.skipChapters || 0;
  const actualMaxWords = opts.enableSplit ? opts.maxWords : Number.MAX_SAFE_INTEGER;
  // A last part TTC would refuse is merged into the one before, whatever Min says.
  const minWords = opts.skipShortChapters ? Math.max(opts.minWords, SHORT_CHAPTER_WORDS) : opts.minWords;
  const actualMinWords = opts.enableSplit ? minWords : 0;

  let parsedChapters: ParsedChapter[];
  // Source chapter of each entry of parsedChapters (parts of one chapter share it).
  let sourceChapters: number[];
  if (opts.localSortMode === 'file' && opts.fileFirstLineTitle) {
    // Each file is one chapter; its first non-empty line is the title.
    const result = splitFilesByFirstLine(files, actualMaxWords, opts.roundUp, actualMinWords, opts.splitFromChapter);
    sourceChapters = result.parts.map(part => part.chapterIndex);
    parsedChapters = result.parts.map((part, index) => ({
      index: index + 1 + skip,
      title: part.title,
      content: part.content,
      word_count: part.wordCount,
      file_name: part.fileName,
    }));
  } else {
    // Concatenate all files and split on "Chương X" headings.
    // splitMultipleChapters handles duplicate title removal internally.
    const rawFolderText = files.map(f => f.text).join('\n\n');
    const result = splitMultipleChapters(rawFolderText, actualMaxWords, opts.roundUp, actualMinWords, opts.splitFromChapter);
    sourceChapters = result.parts.map(part => part.chapterIndex);
    parsedChapters = result.parts.map((part, index) => ({
      index: index + 1 + skip,
      title: part.title || `Chương ${index + 1 + skip}`,
      content: part.content || part.text,
      word_count: part.wordCount,
      file_name: 'local_folder',
    }));
  }

  // One group per source chapter, in final order.
  let groups: ParsedChapter[][] = [];
  parsedChapters.forEach((ch, i) => {
    if (i > 0 && sourceChapters[i] === sourceChapters[i - 1]) groups[groups.length - 1].push(ch);
    else groups.push([ch]);
  });
  // In 'name' mode sort WHOLE chapters by title (like the server does), never the parts of a split
  // chapter one by one: two chapters with the same title would interleave their parts.
  if (opts.localSortMode === 'name') {
    groups = groups
      .map(parts => ({
        // A split chapter's parts are titled "<title> (i/n)"; the chapter itself is "<title>".
        title: parts.length > 1 ? parts[0].title.slice(0, -` (1/${parts.length})`.length) : parts[0].title,
        parts,
      }))
      .sort(naturalTitleSort)
      .map(g => g.parts);
  }

  const chapters: ParsedChapter[] = [];
  const skipped: SkippedChapter[] = [];
  for (const group of groups) {
    const [only] = group;
    if (opts.skipShortChapters && group.length === 1 && only.word_count < SHORT_CHAPTER_WORDS) {
      skipped.push({ title: only.title, word_count: only.word_count, file_name: only.file_name, after: skip + chapters.length });
      continue;
    }
    chapters.push(...group);
  }
  return { chapters: chapters.map((ch, i) => ({ ...ch, index: i + 1 + skip })), skipped };
}

/**
 * Price every chapter that qualifies, whether or not it is already on the web:
 * re-uploading an existing VIP chapter must keep it VIP.
 */
export function applyChapterPrices(chapters: ParsedChapter[], opts: ChapterPriceOptions): ParsedChapter[] {
  if (opts.chapterPrice <= 0) return chapters;
  return chapters.map(c => {
    // TTC only allows VIP from a certain chapter number on (c.index already includes skipChapters)
    if (opts.vipFromChapter > 0 && c.index < opts.vipFromChapter) return { ...c, price: 0 };
    // TTC rejects VIP on short chapters, so upload those free
    if (opts.vipMinWords > 0 && c.word_count < opts.vipMinWords) return { ...c, price: 0 };
    return { ...c, price: opts.chapterPrice };
  });
}
