import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { SettingsProvider } from '@/features/settings/context/SettingsContext';
import type { TtcStory } from '../types';
import { useFolderSyncStatus } from './useFolderSyncStatus';

const words = (n: number) => Array(n).fill('chữ').join(' ');
const FOLDERS: Record<string, { name: string; text: string }[]> = {
  '/short': [{ name: '1.txt', text: `Chương 1: Lời tác giả\n\n${words(50)}` }],
  '/untitled': [{ name: '1.txt', text: 'không có tiêu đề' }],
  '/mixed': [
    { name: '1.txt', text: `Chương 1: Lời tác giả\n\n${words(50)}` },
    { name: '2.txt', text: `Chương 2: Hai\n\n${words(600)}` },
  ],
};
vi.mock('@tauri-apps/api/core', () => ({ invoke: async (_cmd: string, args: { folderPath: string }) => FOLDERS[args.folderPath] }));
// jsdom has no Web Worker: parse on the test thread instead.
vi.mock('../utils/chapterParser', async () => {
  const { parseLocalChapters } = await import('../utils/localChapters');
  return {
    createChapterParser: () => ({
      allChapters: async (...args: Parameters<typeof parseLocalChapters>) => parseLocalChapters(...args),
      dispose: () => {},
    }),
  };
});

const story = (id: number) => ({ id, title: `Truyện ${id}`, total_chapters: 0, latest_chapter_title: null }) as TtcStory;
const BOOKS = [story(1), story(2), story(3)];

describe('useFolderSyncStatus', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('tells a folder whose every chapter is left out from one without chapters', async () => {
    const folder = (folderPath: string) => ({ ttcUploader: { folderPath, enableSplit: false, skipShortChapters: true } });
    localStorage.setItem('nk_book_settings', JSON.stringify({ 1: folder('/short'), 2: folder('/untitled'), 3: folder('/mixed') }));
    const { result } = renderHook(() => useFolderSyncStatus(BOOKS, true), { wrapper: SettingsProvider });
    await waitFor(() => expect(result.current.done).toBe(3));
    expect(result.current.statusOf(1)).toEqual({ kind: 'error', reason: 'Mọi chương trong folder đều dưới 500 chữ nên bị bỏ, không còn chương nào để đăng' });
    expect(result.current.statusOf(2)).toEqual({ kind: 'error', reason: 'Không tách được chương nào từ folder' });
    expect(result.current.statusOf(3)).toEqual({ kind: 'ahead', localCount: 1, remoteCount: 0 });
  });
});
