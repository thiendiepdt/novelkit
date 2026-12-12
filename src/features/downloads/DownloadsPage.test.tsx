import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DownloadQueueManager } from '@/shared/components';
import { DownloadQueueProvider } from '@/shared/context/DownloadQueueContext';
import { useDownloadQueue } from '@/shared/context/useDownloadQueue';
import type { DownloadAllOptions, DownloadReport } from '@/shared/types/download';
import DownloadsPage from './DownloadsPage';

vi.mock('@/shared/utils/platform', () => ({ isTauri: () => true }));
const invoke = vi.fn<(command: string, args: { options: DownloadAllOptions }) => Promise<unknown>>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string, args: never) => invoke(command, args) }));
let progress: (event: { payload: object }) => void = () => {};
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_name: string, handler: typeof progress) => {
    progress = handler;
    return () => {};
  },
  emit: async () => {},
}));

const OPTIONS: DownloadAllOptions = { book_id: 7, book_title: 'Kiếm Đạo', save_dir: 'D:\\truyen\\a.txt', mode: 'single' };
const report = (patch: Partial<DownloadReport> = {}): DownloadReport => ({
  total: 300, success: 300, missing: [], setbacks: {}, stopped: null, absent: [], ...patch,
});
const missing = (reason: string, ...numbers: number[]) => numbers.map((n) => ({ chapterNumber: n, title: `Chương ${n}`, reason }));

function Start() {
  const { addJob } = useDownloadQueue();
  return <button onClick={() => addJob(OPTIONS)}>tải</button>;
}
async function download(answer: () => Promise<unknown>) {
  invoke.mockImplementation(answer);
  render(
    <DownloadQueueProvider>
      <Start />
      <DownloadsPage />
    </DownloadQueueProvider>,
  );
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'tải' })));
}

beforeEach(() => {
  invoke.mockReset();
});

describe('DownloadsPage', () => {
  it('calls a download a success only when every chapter is there', async () => {
    await download(async () => report());
    expect(screen.getByText('Thành công')).toBeTruthy();
    expect(screen.getByText('Đã lưu 300/300 chương')).toBeTruthy();
    expect(screen.queryByText(/từ chối tạm thời/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tải lại' })).toBeNull();
  });

  it('names the missing chapters, by reason', async () => {
    await download(async () =>
      report({ success: 297, missing: [...missing('HTTP 500', 57, 90), ...missing('HTTP 404', 120)], setbacks: { 'HTTP 500': 14, 'HTTP 429': 3 } }),
    );
    expect(screen.getByText('Thiếu 3 chương')).toBeTruthy();
    expect(screen.queryByText('Thành công')).toBeNull();
    expect(screen.getByText('Thiếu 2 chương (HTTP 500): 57, 90')).toBeTruthy();
    expect(screen.getByText('Thiếu 1 chương (HTTP 404): 120')).toBeTruthy();
    expect(screen.getByText(/từ chối tạm thời 17 lần.*HTTP 500 × 14, HTTP 429 × 3/)).toBeTruthy();
  });

  it('says why it stopped, and which numbers TTC itself does not have', async () => {
    await download(async () =>
      report({ success: 40, missing: missing('chưa tải tới', ...Array.from({ length: 260 }, (_, i) => i + 41)), stopped: 'Phiên đăng nhập TTC đã hết hạn', absent: [12] }),
    );
    expect(screen.getByText('Đã lưu 40/300 chương. Dừng giữa chừng: Phiên đăng nhập TTC đã hết hạn')).toBeTruthy();
    expect(screen.getByText(/Thiếu 260 chương \(chưa tải tới\): 41, 42,.* 70 và 230 chương nữa/)).toBeTruthy();
    expect(screen.getByText('Trên TTC không có chương số 12, không phải do tải thiếu.')).toBeTruthy();
  });

  it('downloads again with the same choices when something is missing or it failed', async () => {
    await download(async () => report({ success: 299, missing: missing('HTTP 500', 57) }));
    invoke.mockImplementation(async () => report());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Tải lại' })));
    await waitFor(() => expect(screen.getByText('Thành công')).toBeTruthy());
    expect(invoke.mock.calls.map(([, { options }]) => options)).toEqual([OPTIONS, OPTIONS]);
    // The new one takes the place of the old.
    expect(screen.queryByText('Thiếu 1 chương')).toBeNull();
  });

  it('keeps the error of a download that brought nothing', async () => {
    await download(() => Promise.reject('Lỗi khi lấy danh sách chương trang 1: HTTP 500'));
    expect(screen.getByText('Thất bại')).toBeTruthy();
    expect(screen.getByText(/danh sách chương trang 1/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tải lại' })).toBeTruthy();
  });

  it('tells that it waits for TTC, and is not stuck', async () => {
    await download(() => new Promise(() => {}));
    act(() => progress({ payload: { current: 56, total: 300, current_title: 'Chương 57', status: 'downloading', message: 'Chờ 31 giây rồi tải tiếp (HTTP 429)' } }));
    expect(screen.getByText('Chờ 31 giây rồi tải tiếp (HTTP 429)')).toBeTruthy();
  });
});

describe('DownloadQueueManager', () => {
  it('does not call an incomplete download finished', async () => {
    invoke.mockImplementation(async () => report({ success: 298, missing: missing('HTTP 500', 57, 58) }));
    render(
      <DownloadQueueProvider>
        <Start />
        <MemoryRouter>
          <DownloadQueueManager />
        </MemoryRouter>
      </DownloadQueueProvider>,
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'tải' })));
    for (const button of screen.getAllByRole('button')) if (button.textContent !== 'tải') fireEvent.click(button);
    expect(await screen.findByText('Thiếu 2 chương')).toBeTruthy();
    expect(screen.queryByText('Hoàn tất')).toBeNull();
  });
});
