import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { SettingsProvider } from '@/features/settings/context/SettingsContext';
import type { TtcStory } from '../types';
import { duplicateReason, useMeoResync } from './useMeoResync';
import type { MeoGenre, MeoLink } from './types';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
/** The options each folder was parsed with. */
const parsedWith = vi.hoisted(() => [] as { skipShortChapters: boolean }[]);
// jsdom has no Web Worker: parse on the test thread instead.
vi.mock('../utils/chapterParser', async () => {
  const { parseLocalChapters } = await import('../utils/localChapters');
  return {
    createChapterParser: () => ({
      firstChapter: async () => null,
      allChapters: async (...args: Parameters<typeof parseLocalChapters>) => {
        parsedWith.push(args[1]);
        return parseLocalChapters(...args);
      },
      dispose: () => {},
    }),
  };
});
// jsdom has no canvas.
vi.mock('./cover', () => ({ buildMeoCover: async () => ({ full: 'FULL', thumb: 'THUMB', previewUrl: 'data:,' }) }));

const GENRES: MeoGenre[] = [
  { slug: 'co-dai', name: 'Cổ đại', kind: 'genre', sort: 1 },
  { slug: 'ngot-ngao', name: 'Ngọt ngào', kind: 'tag', sort: 2 },
];

const story = (id: number, title: string): TtcStory => ({
  id,
  title,
  author: 'Mộc Lan',
  poster: `/stories/${id}/poster.jpg`,
  category: 'Cổ đại',
  status: 'ongoing',
  total_chapters: 2,
  latest_chapter_title: 'Chương 2: Hai',
  last_chap_updated: null,
  views: 0,
  follows: 0,
  gender: 'Nữ',
  chinese_title: `书${id}`,
  chinese_link: '',
  author_original: '木兰',
  description: 'Văn án.',
});

const A = story(1, 'Truyện A');
const B = story(2, 'Truyện B');
const C = story(3, 'Truyện C');
const D = story(4, 'Truyện D (chưa sync)');

const link = (bookId: number, chapters = 2): MeoLink => ({ bookId, slug: `s${bookId}`, genres: ['co-dai', 'ngot-ngao'], editorNote: 'Hay.', chapters, at: 1 });
const LINKS: Record<number, MeoLink> = { 1: link(101), 2: link(102), 3: link(103) };

const FILES = [
  { name: '1.txt', text: 'Chương 1: Một\n\nNội dung một.' },
  { name: '2.txt', text: 'Chương 2: Hai\n\nNội dung hai.' },
  { name: '3.txt', text: 'Chương 3: Ba\n\nNội dung ba.' },
];

const duplicate = (id: number, chaptersDeleted = 0) => ({
  status: 409,
  code: 'duplicate_book',
  message: 'Trùng',
  details: { matches: [{ id, slug: `s${id}`, title: `Mèo ${id}`, isPublished: true, chapterCount: 3, fields: ['titleZh'], chaptersDeleted, commentsDeleted: 0 }] },
});

/** Replies to `meotruyen_import_open` per TTC story id (appId), in order; default: its own book, nothing deleted. */
let openReplies: Record<number, unknown[]> = {};
let sendGate: Promise<void> | null = null;
const calls = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1]);

const wrapper = ({ children }: { children: ReactNode }) => <SettingsProvider>{children}</SettingsProvider>;

function setFolders(folders: Record<number, string>) {
  localStorage.setItem(
    'nk_book_settings',
    JSON.stringify(Object.fromEntries(Object.entries(folders).map(([id, folderPath]) => [id, { ttcUploader: { folderPath, enableSplit: false } }]))),
  );
}

describe('useMeoResync', () => {
  beforeEach(() => {
    localStorage.clear();
    parsedWith.length = 0;
    localStorage.setItem('nk_global_settings', JSON.stringify({ meoTruyen: { token: 'mtk_test' } }));
    setFolders({ 1: '/books/a', 2: '/books/b', 3: '/books/c' });
    openReplies = {};
    sendGate = null;
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      switch (cmd) {
        case 'meotruyen_token_source':
          return 'settings';
        case 'meotruyen_genres':
          return GENRES;
        case 'ttc_read_folder_files':
          return FILES;
        case 'meotruyen_import_open': {
          const input = args.input as { appId: number; overwriteBookId?: number };
          if (input.overwriteBookId) return { jobId: `job-${input.appId}`, slug: `s${input.overwriteBookId}` };
          const reply = openReplies[input.appId]?.shift() ?? duplicate(LINKS[input.appId].bookId);
          if ('code' in (reply as object)) throw reply;
          return reply;
        }
        case 'meotruyen_import_send':
          if (sendGate) await sendGate;
          return { received: 3 };
        case 'meotruyen_import_finalize':
          return { id: Number(String(args.jobId).slice(4)) + 100, slug: `s${Number(String(args.jobId).slice(4)) + 100}` };
        default:
          throw new Error(`unexpected invoke ${cmd}`);
      }
    });
  });

  const render = (saveLink = vi.fn()) => ({ saveLink, ...renderHook(() => useMeoResync([A, D, B, C], LINKS, saveLink), { wrapper }) });

  it('lists the synced stories only, and sends the ticked ones in order as updates of their own book', async () => {
    const { result, saveLink } = render();
    expect(result.current.rows.map((r) => r.story.id)).toEqual([1, 2, 3]);

    act(() => result.current.setMany([3, 1], true));
    await act(() => result.current.run());

    const opens = calls('meotruyen_import_open').map((a) => a.input);
    expect(opens.map((i) => [i.appId, i.overwriteBookId])).toEqual([
      [1, undefined],
      [1, 101],
      [3, undefined],
      [3, 103],
    ]);
    // The saved picks are sent again; no model is asked.
    expect(opens[1]).toMatchObject({ genres: ['co-dai', 'ngot-ngao'], editorNote: 'Hay.', cover: { full: 'FULL', thumb: 'THUMB' } });
    expect(calls('ai_generate_json')).toHaveLength(0);
    expect(calls('meotruyen_import_send').map((a) => a.jobId)).toEqual(['job-1', 'job-3']);

    expect(result.current.states).toEqual({
      1: { kind: 'done', chapters: 3, created: false },
      3: { kind: 'done', chapters: 3, created: false },
    });
    expect(saveLink).toHaveBeenCalledTimes(2);
    expect(saveLink).toHaveBeenCalledWith(1, expect.objectContaining({ bookId: 101, slug: 's101', genres: ['co-dai', 'ngot-ngao'], editorNote: 'Hay.', chapters: 3 }));
    expect(saveLink.mock.calls[0][1].at).toBeGreaterThan(1);
    expect(result.current.running).toBe(false);
  });

  it('keeps every chapter of a book that leaves short ones out on TTC', async () => {
    localStorage.setItem('nk_book_settings', JSON.stringify({ 1: { ttcUploader: { folderPath: '/books/a', enableSplit: false, skipShortChapters: true } } }));
    const { result } = render();
    act(() => result.current.toggle(1));
    await act(() => result.current.run());

    expect(parsedWith.map((o) => o.skipShortChapters)).toEqual([false]);
    expect(result.current.states[1]).toMatchObject({ kind: 'done', chapters: 3 });
  });

  it('skips what would need a question, reports errors, and goes on with the next story', async () => {
    setFolders({ 2: '/books/b', 3: '/books/c' });
    openReplies = {
      2: [duplicate(102, 4)],
      3: [{ status: 400, code: 'bad_import', message: 'Dữ liệu sai.', details: {} }],
    };
    const { result, saveLink } = render();
    act(() => result.current.setMany([1, 2, 3], true));
    await act(() => result.current.run());

    expect(result.current.states[1]).toEqual({ kind: 'skipped', reason: 'Truyện chưa chọn folder chương.' });
    expect(result.current.states[2]).toMatchObject({ kind: 'skipped', reason: expect.stringContaining('xoá 4 chương') });
    expect(result.current.states[3]).toMatchObject({ kind: 'error' });
    expect(calls('meotruyen_import_send')).toHaveLength(0);
    expect(saveLink).not.toHaveBeenCalled();
  });

  it('imports a new draft when the book is gone from the site, and saves its new id', async () => {
    openReplies = { 1: [{ jobId: 'job-1', slug: 'moi' }] };
    const { result, saveLink } = render();
    act(() => result.current.toggle(1));
    await act(() => result.current.run());

    expect(result.current.states[1]).toEqual({ kind: 'done', chapters: 3, created: true });
    expect(saveLink).toHaveBeenCalledWith(1, expect.objectContaining({ bookId: 101, slug: 's101', chapters: 3 }));
  });

  it('stops in the middle: the story being sent is left as it was and the rest is not touched', async () => {
    let release!: () => void;
    sendGate = new Promise<void>((r) => (release = r));
    const { result, saveLink } = render();
    act(() => result.current.setMany([1, 2], true));

    let running!: Promise<void>;
    act(() => {
      running = result.current.run();
    });
    await waitFor(() => expect(result.current.states[1]?.kind).toBe('sending'));
    act(() => result.current.stop());
    release();
    await act(() => running);

    expect(calls('meotruyen_import_finalize')).toHaveLength(0);
    expect(calls('meotruyen_import_open').every((a) => a.input.appId === 1)).toBe(true);
    expect(result.current.states).toEqual({ 1: { kind: 'stopped' } });
    expect(saveLink).not.toHaveBeenCalled();
    expect(result.current.running).toBe(false);
  });
});

describe('duplicateReason', () => {
  const match = (id: number, chaptersDeleted: number) => ({
    id,
    slug: 's',
    title: `Mèo ${id}`,
    isPublished: true,
    chapterCount: 1,
    fields: ['titleZh' as const],
    chaptersDeleted,
    commentsDeleted: 0,
  });

  it('names the chapters an update would delete, or the other book', () => {
    expect(duplicateReason([match(7, 2)], 7)).toContain('xoá 2 chương');
    expect(duplicateReason([match(8, 0)], 7)).toContain('"Mèo 8"');
  });
});
