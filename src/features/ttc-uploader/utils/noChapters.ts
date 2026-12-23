import type { ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import type { ChapterParser } from './chapterParser';
import type { LocalParseOptions } from './localChapters';

/** Said of a folder whose every chapter "Bỏ chương dưới 500 chữ" leaves out. */
export const ALL_LEFT_OUT = 'Mọi chương trong folder đều dưới 500 chữ nên bị bỏ, không còn chương nào để đăng';

/**
 * Why a folder that was read gives no chapter to post: every one was left out as too short, or
 * `otherwise`.
 */
export async function noChapterReason(
  parser: Pick<ChapterParser, 'allChapters'>,
  files: ChapterFile[],
  opts: LocalParseOptions,
  otherwise: string,
): Promise<string> {
  if (!opts.skipShortChapters) return otherwise;
  const all = await parser.allChapters(files, { ...opts, skipShortChapters: false });
  return all.length > 0 ? ALL_LEFT_OUT : otherwise;
}
