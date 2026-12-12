import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { UploadToolbar } from './UploadToolbar';
import type { ParsedChapter } from '../types';

type Props = ComponentProps<typeof UploadToolbar>;

const CHAPTER: ParsedChapter = { index: 1, title: 'Chương 1', content: '', word_count: 1500, file_name: '1.txt' };

function renderToolbar(patch: Partial<Props> = {}) {
  const props: Props = {
    folderPath: 'D:/truyen/7',
    chapters: [CHAPTER],
    loadingChapters: false,
    syncMode: 'range',
    fromIndex: 1,
    toIndex: 1,
    delayMs: 200,
    progress: { current: 0, total: 0, current_title: '', success: 0, failed: 0, status: 'idle' },
    enableSplit: true,
    splitFromChapter: 1,
    maxWords: 1700,
    minWords: 1000,
    roundUp: false,
    localSortMode: 'name',
    fileFirstLineTitle: false,
    chapterPrice: 90,
    unlockTimer: '',
    vipMinWords: 1450,
    vipFromChapter: 51,
    skipChapters: 0,
    onPickFolder: vi.fn(),
    onReloadFolder: vi.fn(),
    onSyncModeChange: vi.fn(),
    onFromIndexChange: vi.fn(),
    onToIndexChange: vi.fn(),
    onDelayChange: vi.fn(),
    onEnableSplitChange: vi.fn(),
    onSplitFromChapterChange: vi.fn(),
    onMaxWordsChange: vi.fn(),
    onMinWordsChange: vi.fn(),
    onRoundUpChange: vi.fn(),
    onLocalSortModeChange: vi.fn(),
    onFileFirstLineTitleChange: vi.fn(),
    onChapterPriceChange: vi.fn(),
    onUnlockTimerChange: vi.fn(),
    onVipMinWordsChange: vi.fn(),
    onVipFromChapterChange: vi.fn(),
    onSkipChaptersChange: vi.fn(),
    onUpload: vi.fn(),
    onCancelUpload: vi.fn(),
    onRemoveJob: vi.fn(),
    uploadMode: 'now',
    onUploadModeChange: vi.fn(),
    uploadModeLock: null,
    modeControls: <p>điều khiển riêng</p>,
    ...patch,
  };
  render(<UploadToolbar {...props} />);
  return props;
}

/** What the toolbar shows, by the parts that depend on the mode. */
const shown = () => ({
  modes: screen.queryByRole('group', { name: 'Cách đăng' }) !== null,
  sync: screen.queryByText('Chế độ:') !== null,
  range: screen.queryByText('Đến:') !== null,
  delay: screen.queryByText('Delay:') !== null,
  split: screen.queryByText('Max:') !== null,
  vip: screen.queryByText('VIP:') !== null && screen.queryByText('Tối thiểu:') !== null,
  upload: screen.queryByRole('button', { name: 'Upload' }) !== null,
  controls: screen.queryByText('điều khiển riêng') !== null,
});

describe('UploadToolbar', () => {
  it('uploads now with every setting', () => {
    const props = renderToolbar({ uploadMode: 'now' });
    expect(shown()).toEqual({ modes: true, sync: true, range: true, delay: true, split: true, vip: true, upload: true, controls: false });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(props.onUpload).toHaveBeenCalledTimes(1);
  });

  it('drips from this machine: its own controls, and the delay it uses', () => {
    renderToolbar({ uploadMode: 'drip' });
    expect(shown()).toEqual({ modes: true, sync: false, range: false, delay: true, split: true, vip: true, upload: false, controls: true });
  });

  it('goes through the server: only the settings the server has', () => {
    renderToolbar({ uploadMode: 'server' });
    expect(shown()).toEqual({ modes: true, sync: false, range: false, delay: false, split: true, vip: true, upload: false, controls: true });
  });

  it.each<[Props['uploadMode'], boolean]>([
    ['now', false],
    ['drip', false],
    // Opened on another machine, without a folder: its state and its buttons must still be there.
    ['server', true],
  ])('without chapters, in mode %s: controls %s', (uploadMode, controls) => {
    renderToolbar({ uploadMode, chapters: [], folderPath: '' });
    expect(shown()).toMatchObject({ modes: controls, upload: false, controls });
  });

  it('offers the three ways, and locks the others with the reason', async () => {
    const props = renderToolbar({ uploadMode: 'now' });
    fireEvent.click(screen.getByRole('button', { name: 'Nổi bảng qua server' }));
    expect(props.onUploadModeChange).toHaveBeenCalledWith('server');
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Nổi bảng qua server' }).parentElement!);
    expect((await screen.findByRole('tooltip')).textContent).toBe(
      'Đưa truyện lên server, server tự đăng mỗi 12 giờ kể cả khi tắt máy',
    );
  });

  it('cannot leave the server while the story is locked', async () => {
    renderToolbar({ uploadMode: 'server', uploadModeLock: 'đang ở trên server' });
    const disabled = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name }).disabled;
    expect(['Đăng ngay', 'Nổi trên bảng cập nhật', 'Nổi bảng qua server'].map(disabled)).toEqual([true, true, false]);
    expect(screen.getByRole('button', { name: 'Nổi bảng qua server' }).getAttribute('aria-pressed')).toBe('true');
    // The reason is tied to the buttons it disables, and to no other.
    const reason = (name: string) =>
      document.getElementById(screen.getByRole('button', { name }).getAttribute('aria-describedby') ?? '')?.textContent;
    expect(['Đăng ngay', 'Nổi trên bảng cập nhật', 'Nổi bảng qua server'].map(reason)).toEqual([
      'đang ở trên server',
      'đang ở trên server',
      undefined,
    ]);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Đăng ngay' }).parentElement!);
    expect((await screen.findByRole('tooltip')).textContent).toBe('đang ở trên server');
  });
});

describe('UploadToolbar on a laptop screen', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each<[Props['uploadMode'], boolean, boolean]>([
    ['now', true, false],
    ['drip', true, true],
    ['server', false, true],
  ])('collapses its settings into one line, mode %s: delay %s, controls %s', (uploadMode, delay, controls) => {
    renderToolbar({ uploadMode });
    const summary = screen.getByTitle(/chia 1000–1700 chữ/).textContent!;
    expect(summary).toContain('VIP 90 hoa');
    expect(summary.includes('delay 200ms')).toBe(delay);
    expect(shown()).toMatchObject({ split: false, vip: false, delay: false, controls });
    expect(screen.getAllByRole('button', { name: 'Tùy chọn' })).toHaveLength(1);
    // Short names: everything shares the line.
    expect(screen.getByRole('button', { name: 'Qua server' })).toBeTruthy();
  });

  it('shows all of them when a story on the server has no chapter here', () => {
    renderToolbar({ uploadMode: 'server', chapters: [] });
    expect(shown()).toMatchObject({ modes: true, split: true, vip: true, controls: true });
    expect(screen.queryByRole('button', { name: 'Tùy chọn' })).toBeNull();
  });
});
