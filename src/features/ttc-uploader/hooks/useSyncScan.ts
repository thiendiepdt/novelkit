import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useSettingsContext } from '@/features/settings/context/SettingsContext';
import { notifyUser } from '@/shared/utils/notify';
import { useUploadQueueContext } from '@/shared/context/UploadQueueContext';
import type { UploadJob } from '@/shared/context/uploadQueueDefs';
import type { ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import type { ParsedChapter, TtcStory, UploadOptions } from '../types';
import { applyChapterPrices, parseOptionsFromSettings } from '../utils/localChapters';
import { createChapterParser, type ChapterParser } from '../utils/chapterParser';
import { compareChapters, planSync } from '../utils/syncCompare';
import { fetchAllBooks, fetchAllChapters } from '../utils/ttcLists';
import { useDrip } from '../drip';
import { useBoard } from '../board';
import { describeBoardError } from '../board/client';
import type { FolderCheck } from '../board/folderCheck';
import { BoardApiError } from '../board/types';

/** Every status a story can have in the list: a sync applies to all of them. */
const ALL_STATUSES = 'ongoing,full,paused';

export type SyncRowState =
  | { kind: 'waiting' }
  | { kind: 'checking' }
  | { kind: 'invalid'; reason: string }
  /** Nothing to upload. `remoteExtra`: TTC chapters beyond the end of the folder. */
  | { kind: 'synced'; localCount: number; remoteExtra: number }
  /** Only new chapters: uploading them appends to TTC. */
  | { kind: 'new'; options: UploadOptions; from: number; to: number }
  /**
   * A chapter already on TTC differs from the folder: uploading overwrites from `fromIndex` to
   * the end of the folder. `firstDiff` names the first difference so the user can judge it.
   */
  | {
      kind: 'changed';
      options: UploadOptions;
      fromIndex: number;
      toIndex: number;
      newCount: number;
      firstDiff: { local: string; remote: string };
    }
  /** A story the server publishes: its folder is pushed to the server, never to TTC. */
  | { kind: 'server-new'; digest: string; newCount: number }
  /** Pushing it overwrites chapters on TTC, or the server loses chapters it keeps. */
  | { kind: 'server-changed'; digest: string; overwrite: ReadyCheck['overwrite']; shrink: ReadyCheck['shrink'] }
  /** The server has a command at work for the story (a push of another scan, say): not checked. */
  | { kind: 'server-busy' };

type ReadyCheck = Extract<FolderCheck, { kind: 'ready' }>;

/** How far the push of a story to the server got. */
export interface ServerJob {
  status: UploadJob['status'];
  error?: string;
  /** What was agreed to no longer holds: only a new scan can offer the story again. */
  rescan?: true;
}

/** How many stories `enqueue` took, per way, and how many it skipped because the server took them. */
export interface EnqueueResult {
  uploads: number;
  pushes: number;
  locked: number;
}

export interface SyncRow {
  book: TtcStory;
  state: SyncRowState;
}

/** Rust commands reject with a bare string, JS code with an Error: show either. */
function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return String(e);
}

/** Label of the queued job, as the upload queue lists it. */
export function syncJobTitle(row: SyncRow): string {
  const { state } = row;
  if (state.kind === 'new') {
    const count = state.options.chapters.length;
    return `${row.book.title} · ${count} chương mới`;
  }
  if (state.kind === 'changed') return `${row.book.title} · ghi đè chương ${state.fromIndex}–${state.toIndex}`;
  return row.book.title;
}

/**
 * "Quét chương mới": for every story with a folder, compares the folder with the chapter list
 * of TTC (the same comparison as the "So sánh & Upload" tab) and queues the uploads that bring
 * TTC up to date, one job per story.
 *
 * @param account - username of the active TTC account: the queued uploads run on it even if
 *   the user switches accounts before they start.
 */
export function useSyncScan(account?: string | null) {
  const { getSettingsForBook, bookSettings } = useSettingsContext();
  const { addJob } = useUploadQueueContext();
  const { snapshot: drip } = useDrip();
  const { engine, snapshot: board } = useBoard();
  // Stories dripping to stay on the update board: uploading their new chapters at once would end that.
  const dripRef = useRef(drip);
  useEffect(() => {
    dripRef.current = drip;
  }, [drip]);

  const [rows, setRows] = useState<SyncRow[]>([]);
  const [loadingBooks, setLoadingBooks] = useState(false);
  const [checkedCount, setCheckedCount] = useState(0);
  /** Stories skipped because no folder was picked for them. */
  const [noFolderCount, setNoFolderCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** book id → id of the upload job queued from here */
  const [jobIds, setJobIds] = useState<Record<number, string>>({});
  /** book id → how the push to the server went */
  const [ownServerJobs, setServerJobs] = useState<Record<number, ServerJob>>({});
  /** Why the listed stories cannot be asked about: the refresh at the start of the scan failed. */
  const refreshErrorRef = useRef<string | null>(null);
  // What the engine does for a story is what counts, whoever asked for it (an earlier scan, another page).
  const busyBooks = board?.busyBooks;
  const working = board?.activity?.bookId;
  const serverJobs = useMemo(() => {
    const jobs = { ...ownServerJobs };
    for (const bookId of busyBooks ?? []) jobs[bookId] = { status: working === bookId ? 'uploading' : 'pending' };
    return jobs;
  }, [ownServerJobs, busyBooks, working]);

  // A new run (or unmount) makes the results of an older run stale.
  const runIdRef = useRef(0);
  const parserRef = useRef<ChapterParser | null>(null);
  useEffect(() => () => {
    runIdRef.current++;
    parserRef.current?.dispose();
    parserRef.current = null;
  }, []);

  // Read through a ref so a running scan does not restart when settings change.
  const settingsRef = useRef({ getSettingsForBook, bookSettings });
  useEffect(() => {
    settingsRef.current = { getSettingsForBook, bookSettings };
  }, [getSettingsForBook, bookSettings]);

  const folderOf = useCallback(
    (bookId: number) => settingsRef.current.bookSettings[bookId]?.ttcUploader?.folderPath || '',
    [],
  );

  /** A story the server publishes: the engine compares its folder with the server and with TTC. */
  const scanServerBook = useCallback(async (book: TtcStory): Promise<SyncRowState> => {
    let check: FolderCheck;
    try {
      check = await engine!.check(book.id, account ?? '');
    } catch (e) {
      return { kind: 'invalid', reason: describeBoardError(e) };
    }
    if (check.kind === 'invalid') return { kind: 'invalid', reason: check.reason };
    if (check.kind === 'same') return { kind: 'synced', localCount: check.originals, remoteExtra: 0 };
    const { digest, newCount, overwrite, shrink } = check;
    return overwrite || shrink
      ? { kind: 'server-changed', digest, overwrite, shrink }
      : { kind: 'server-new', digest, newCount };
  }, [engine, account]);

  const scanBook = useCallback(async (book: TtcStory): Promise<SyncRowState> => {
    if (engine) {
      // Before everything: a story the server publishes is never given to TTC, dripping or not.
      if (engine.storyOf(book.id)) {
        // A story that is being pushed is told as such, whatever the refresh said.
        if (engine.getSnapshot().busyBooks.includes(book.id)) return { kind: 'server-busy' };
        if (refreshErrorRef.current !== null) return { kind: 'invalid', reason: refreshErrorRef.current };
        return scanServerBook(book);
      }
      const lock = engine.lockReason(book.id);
      if (lock !== null) return { kind: 'invalid', reason: lock };
    }
    if (dripRef.current?.plans.some(p => p.bookId === book.id)) {
      return { kind: 'invalid', reason: 'Đang nổi trên bảng cập nhật: chương mới được đăng nhỏ giọt, không đăng một lượt' };
    }
    const folderPath = folderOf(book.id);
    let files: ChapterFile[];
    try {
      files = await invoke<ChapterFile[]>('ttc_read_folder_files', { folderPath });
    } catch (e) {
      return { kind: 'invalid', reason: `Không đọc được folder: ${errorMessage(e)}` };
    }
    if (files.length === 0) return { kind: 'invalid', reason: 'Folder không có file .txt' };

    const settings = settingsRef.current.getSettingsForBook(book.id);
    parserRef.current ??= createChapterParser();
    let local: ParsedChapter[];
    try {
      local = await parserRef.current.allChapters(files, parseOptionsFromSettings(settings));
    } catch (e) {
      return { kind: 'invalid', reason: `Lỗi tách chương: ${errorMessage(e)}` };
    }
    if (local.length === 0) return { kind: 'invalid', reason: 'Không tách được chương nào từ folder' };

    let remote;
    try {
      remote = await fetchAllChapters(book.id);
    } catch (e) {
      return { kind: 'invalid', reason: `Không tải được danh sách chương trên TTC: ${errorMessage(e)}` };
    }

    const analysis = compareChapters(local, remote);
    const plan = planSync(local, remote, analysis);
    if (plan.kind === 'synced') return { kind: 'synced', localCount: local.length, remoteExtra: plan.remoteExtra };

    const { chapterPrice, vipFromChapter, vipMinWords, uploadDelayMs, unlockTimer } = settings.ttcUploader;
    const options: UploadOptions = {
      book_id: book.id,
      chapters: applyChapterPrices(plan.chapters, { chapterPrice, vipFromChapter, vipMinWords }),
      delay_ms: uploadDelayMs,
      price: chapterPrice,
      unlock_timer: unlockTimer || undefined,
    };

    if (plan.kind === 'new') {
      return { kind: 'new', options, from: plan.chapters[0].index, to: plan.chapters[plan.chapters.length - 1].index };
    }
    const diff = analysis.rows.find(r => r.local.index === plan.fromIndex);
    return {
      kind: 'changed',
      options,
      fromIndex: plan.fromIndex,
      toIndex: plan.toIndex,
      newCount: plan.newCount,
      firstDiff: { local: diff?.local.title ?? '', remote: diff?.remote?.title ?? '' },
    };
  }, [folderOf, engine, scanServerBook]);

  const runScan = useCallback(async () => {
    const runId = ++runIdRef.current;
    setError(null);
    setRows([]);
    setCheckedCount(0);
    setNoFolderCount(0);
    setJobIds({});
    setServerJobs({});
    setLoadingBooks(true);

    // Asked first, and settled before the first story: what the server publishes decides how it is scanned.
    // It never rejects: a failed refresh leaves the last known list, which still locks.
    const refreshed = engine?.refresh();
    refreshErrorRef.current = null;
    let books: TtcStory[];
    try {
      books = await fetchAllBooks(ALL_STATUSES);
    } catch (e) {
      if (runId === runIdRef.current) {
        setError(`Không tải được danh sách truyện: ${errorMessage(e)}`);
        setLoadingBooks(false);
      }
      return;
    }
    await refreshed;
    // The last known list still locks, but it cannot be checked against a server that does not answer.
    refreshErrorRef.current = engine?.getSnapshot().error ?? null;
    if (runId !== runIdRef.current) return;

    // Only a folder picked for this very book counts: another book's chapters must never go up here.
    const withFolder = books.filter(b => folderOf(b.id));
    setNoFolderCount(books.length - withFolder.length);
    const initial: SyncRow[] = withFolder.map(book => ({ book, state: { kind: 'waiting' } }));
    setRows(initial);
    setLoadingBooks(false);

    // One story at a time: each scan reads a folder and the whole chapter list on TTC.
    const setState = (bookId: number, state: SyncRowState) =>
      setRows(prev => prev.map(r => (r.book.id === bookId ? { ...r, state } : r)));
    for (const row of initial) {
      setState(row.book.id, { kind: 'checking' });
      const state = await scanBook(row.book);
      if (runId !== runIdRef.current) return;
      setState(row.book.id, state);
      setCheckedCount(c => c + 1);
    }
  }, [scanBook, folderOf, engine]);

  /**
   * Hand the stories to the engine, which runs its commands one after another and lists them as busy.
   * Each outcome is told on its row; when the user left (closed the modal, scanned again) before the end,
   * one notification tells the whole batch instead.
   */
  const pushToServer = useCallback((pushes: { bookId: number; digest: string; title: string }[]) => {
    const runId = runIdRef.current;
    const setJob = (bookId: number, job: ServerJob) => {
      if (runId === runIdRef.current) setServerJobs(prev => ({ ...prev, [bookId]: job }));
    };
    const outcomes = pushes.map(async ({ bookId, digest, title }) => {
      try {
        await engine!.push(bookId, digest);
        setJob(bookId, { status: 'done' });
        return null;
      } catch (e) {
        // The digest works once, and the story may be gone: only a new scan can offer it again.
        const again = e instanceof BoardApiError && (e.code === 'check_again' || e.code === 'not_on_server');
        const reason = describeBoardError(e);
        setJob(bookId, again ? { status: 'error', error: `${reason} (bấm "Quét lại" rồi đẩy)`, rescan: true } : { status: 'error', error: reason });
        return { title, reason };
      }
    });
    void Promise.all(outcomes).then(results => {
      if (runId === runIdRef.current) return;
      const failed = results.filter(r => r !== null);
      const done = results.length - failed.length;
      const body = failed.length === 0
        ? `Đã đẩy ${done} truyện lên server.`
        : `Đã đẩy ${done} truyện lên server, ${failed.length} lỗi. “${failed[0].title}”: ${failed[0].reason}`;
      void notifyUser('Quét chương mới: đẩy lên server', body);
    });
  }, [engine]);

  /**
   * Queue the upload of each selected story that has something to upload. Stories of the server
   * are pushed to it instead. A story that the server took since the scan is skipped (`locked`).
   */
  const enqueue = useCallback((bookIds: number[]): EnqueueResult => {
    const queued: Record<number, string> = {};
    const pushes: { bookId: number; digest: string; title: string }[] = [];
    const locked: Record<number, string> = {};
    for (const row of rows) {
      const { state } = row;
      if (!bookIds.includes(row.book.id)) continue;
      if (state.kind === 'server-new' || state.kind === 'server-changed') {
        // Waiting, running or done: not again. A failed one can go again, unless it needs a new scan.
        const job = serverJobs[row.book.id];
        if (engine && (!job || (job.status === 'error' && !job.rescan))) pushes.push({ bookId: row.book.id, digest: state.digest, title: row.book.title });
        continue;
      }
      if (state.kind !== 'new' && state.kind !== 'changed') continue;
      // Looked at again: the story may have gone to the server since the scan.
      const lock = engine?.lockReason(row.book.id) ?? null;
      if (lock !== null) {
        locked[row.book.id] = lock;
        continue;
      }
      queued[row.book.id] = addJob({ ...state.options, account: account || undefined }, syncJobTitle(row));
    }
    const lockedIds = Object.keys(locked).map(Number);
    if (lockedIds.length > 0) {
      setRows(prev => prev.map(r => (r.book.id in locked ? { ...r, state: { kind: 'invalid', reason: locked[r.book.id] } } : r)));
    }
    // The old upload of a story that is locked now must not show its badge next to the lock text.
    setJobIds(prev => ({ ...Object.fromEntries(Object.entries(prev).filter(([id]) => !(id in locked))), ...queued }));
    if (pushes.length > 0) {
      setServerJobs(prev => ({ ...prev, ...Object.fromEntries(pushes.map(p => [p.bookId, { status: 'pending' } as ServerJob])) }));
      pushToServer(pushes);
    }
    return { uploads: Object.keys(queued).length, pushes: pushes.length, locked: lockedIds.length };
  }, [rows, addJob, account, engine, serverJobs, pushToServer]);

  const checking = loadingBooks || (rows.length > 0 && checkedCount < rows.length);

  return { rows, loadingBooks, checking, checkedCount, noFolderCount, error, jobIds, serverJobs, runScan, enqueue };
}
