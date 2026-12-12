import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DownloadQueueContext, type DownloadQueueContextType } from '@/shared/context/downloadQueueDefs';
import type { TtcStory } from '../types';
import { DownloadAllModal } from './DownloadAllModal';

vi.mock('@tauri-apps/plugin-dialog', () => ({ save: async () => 'D:\\a.txt', open: async () => 'D:\\truyen' }));

function show(total: number) {
  const addJob = vi.fn();
  render(
    <DownloadQueueContext.Provider value={{ jobs: [], addJob } as unknown as DownloadQueueContextType}>
      <DownloadAllModal book={{ id: 7, title: 'Kiếm Đạo', total_chapters: total } as TtcStory} account="me" onClose={vi.fn()} />
    </DownloadQueueContext.Provider>,
  );
  return addJob;
}

describe('DownloadAllModal', () => {
  it.each([
    [1854, '19 phút'],
    [30, '1 phút'],
  ])('says how long %i chapters take', (total, text) => {
    show(total);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('asks for the files only: the pace is not a choice, TTC sets it', async () => {
    const addJob = show(300);
    expect(screen.queryByText(/luồng|Delay/i)).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu tải' })));
    expect(addJob).toHaveBeenCalledWith({ account: 'me', book_id: 7, book_title: 'Kiếm Đạo', save_dir: 'D:\\a.txt', mode: 'single', chunk_size: 100 });
  });
});
