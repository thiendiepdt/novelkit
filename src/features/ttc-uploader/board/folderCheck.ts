import type { ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import type { AppSettings } from '@/features/settings/types';
import type { TtcChapter } from '../types';
import type { ChapterParser } from '../utils/chapterParser';
import { parseOptionsFromSettings, type LocalParseOptions } from '../utils/localChapters';
import type { FolderManifest } from '../utils/originals';
import { compareChapters } from '../utils/syncCompare';
import { SPLIT_FIELDS, pickSettings, sharedFromApp, type SplitSettings } from './boardState';
import { describeBoardError } from './client';
import type { StoryView } from './types';

export type FolderCheck =
  | { kind: 'invalid'; reason: string }
  /** Nothing changed since this machine's last push, and the server reports no error of the story. */
  | { kind: 'same'; originals: number }
  | {
      kind: 'ready';
      /** Stands for all the user agrees to, see `agreementOf`: for `launch` and `push`. */
      digest: string;
      originals: number;
      newCount: number;
      /** Chapters on TTC the server will overwrite: the folder differs from them. */
      overwrite: { from: number; to: number; local: string; remote: string } | null;
      /** The folder has fewer chapters than the server keeps. */
      shrink: { from: number; to: number } | null;
    };

export interface FolderDeps {
  /** Folder picked for this very story; '' when none. */
  folderOf(bookId: number): string;
  readFolder(path: string): Promise<ChapterFile[]>;
  parser(): Pick<ChapterParser, 'manifest' | 'manifestInfo' | 'allChapters'>;
  /** Every chapter of a story on TTC, by number, read with the login of `account`. */
  fetchRemote(bookId: number, account: string): Promise<TtcChapter[]>;
  settingsFor(bookId: number): AppSettings;
}

/** Why a folder cannot be used, in the words of "Quét chương mới" and the drip. */
class FolderError extends Error {}

async function orFolderError<T>(what: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw new FolderError(`${what}: ${describeBoardError(e)}`);
  }
}

async function readFiles(deps: FolderDeps, bookId: number): Promise<ChapterFile[]> {
  const path = deps.folderOf(bookId);
  if (!path) throw new FolderError('Chưa chọn folder cho truyện này');
  const files = await orFolderError('Không đọc được folder', () => deps.readFolder(path));
  if (files.length === 0) throw new FolderError('Folder không có file .txt');
  return files;
}

/** Cut the folder as `parser` does, in its worker. */
const cut = <T>(work: () => Promise<T>) => orFolderError('Lỗi tách chương', work);

/**
 * All that the answer of `checkFolder` depends on here: the folder (`folderDigest`), how it is cut,
 * and what the server has of the story (undefined: not there). As long as it is the same, the
 * user's "go on" holds.
 */
export function agreementOf(folderDigest: string, split: SplitSettings, story: StoryView | undefined): string {
  return JSON.stringify([folderDigest, SPLIT_FIELDS.map((field) => split[field]), story ? story.originalsTotal : null]);
}

/**
 * What a push of the folder would do, for the user to agree to; sends nothing.
 *
 * The server cuts the originals with the settings IT has and overwrites what differs on TTC, so a
 * story it has (`story`) is compared with those, not with the ones being edited here. How the
 * folder is read (sorting, title line) is known to this machine only.
 *
 * @param pushed - digest of the folder (of that alone) this machine pushed last
 */
export async function checkFolder(
  deps: FolderDeps,
  { bookId, account, story, pushed }: { bookId: number; account: string; story?: StoryView; pushed?: string },
): Promise<FolderCheck> {
  try {
    const files = await readFiles(deps, bookId);
    const settings = deps.settingsFor(bookId);
    const split = pickSettings(story ? story.settings : sharedFromApp(settings), SPLIT_FIELDS);
    const opts: LocalParseOptions = { ...parseOptionsFromSettings(settings), ...split };
    const { digest, count } = await cut(() => deps.parser().manifestInfo(files, opts));
    if (count === 0) throw new FolderError('Không tách được chương nào từ folder');
    // A story in error may be one whose text got lost on the server: it needs this very folder again.
    if (story && story.status !== 'error' && digest === pushed && count === story.originalsTotal) {
      return { kind: 'same', originals: count };
    }

    const local = await cut(() => deps.parser().allChapters(files, opts));
    const remote = await orFolderError('Không tải được danh sách chương trên TTC', () => deps.fetchRemote(bookId, account));
    const { rows, newCount, maxLocalIndex } = compareChapters(local, remote);
    const first = rows.find((row) => row.status === 'changed');
    // Where the server stops (`decideTurn` in its shared/sync/turn.ts): chapters after the folder stay.
    const to = first ? Math.min(remote[remote.length - 1].chapterNumber, maxLocalIndex) : 0;
    return {
      kind: 'ready',
      digest: agreementOf(digest, split, story),
      originals: count,
      newCount,
      overwrite:
        first?.remote && first.local.index <= to
          ? { from: first.local.index, to, local: first.local.title, remote: first.remote.title }
          : null,
      shrink: story && count < story.originalsTotal ? { from: story.originalsTotal, to: count } : null,
    };
  } catch (e) {
    if (e instanceof FolderError) return { kind: 'invalid', reason: e.message };
    throw e;
  }
}

/** The originals of the folder, to push them. */
export async function readFolder(deps: FolderDeps, bookId: number): Promise<FolderManifest> {
  const files = await readFiles(deps, bookId);
  const opts = parseOptionsFromSettings(deps.settingsFor(bookId));
  return cut(() => deps.parser().manifest(files, opts));
}
