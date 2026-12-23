import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BoardApiError } from './types';
import type { StorySettings } from './types';
import { boardClient, describeBoardError } from './client';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

const DEFAULT_SETTINGS_FOR_TEST: StorySettings = {
  enableSplit: true,
  maxWords: 1700,
  minWords: 1000,
  roundUp: false,
  splitFromChapter: 1,
  skipChapters: 0,
  skipShortChapters: false,
  chapterPrice: 0,
  vipFromChapter: 51,
  vipMinWords: 1450,
  unlockTimer: '',
  initialBatch: 100,
  perTurn: 1,
  turnGapMinutes: 725,
  postWindows: '',
};

const UNAUTHORIZED =
  'Server không nhận API key này (sai hoặc đã bị thu hồi). Kiểm tra ở Cài đặt → Server nổi bảng.';

describe('describeBoardError', () => {
  it('explains a 401', () => {
    expect(describeBoardError(new BoardApiError(401, 'unauthorized', 'Unauthorized'))).toBe(UNAUTHORIZED);
  });

  it('shows the label of the field instead of its raw name', () => {
    const e = new BoardApiError(400, 'invalid_settings', 'minWords phải từ 0 đến 1700', { field: 'minWords' });
    expect(describeBoardError(e)).toBe('Min: phải từ 0 đến 1700');
  });

  it('keeps the message of any other error', () => {
    expect(describeBoardError(new BoardApiError(500, 'x', 'Server đang bận'))).toBe('Server đang bận');
  });

  it('understands the raw rejection of invoke', () => {
    expect(describeBoardError({ status: 401, code: 'unauthorized', message: 'no' })).toBe(UNAUTHORIZED);
    expect(describeBoardError('boom')).toBe('boom');
  });
});

describe('boardClient', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  const settings = { ...DEFAULT_SETTINGS_FOR_TEST };
  const originals = [{ splitOrdinal: 1, title: 'Chương 1', content: 'x' }];
  const table: [string, string, () => Promise<unknown>, Record<string, unknown>][] = [
    ['me', 'board_me', () => boardClient.me('k:1'), { apiKey: 'k:1' }],
    ['overview', 'board_overview', () => boardClient.overview('k:1'), { apiKey: 'k:1' }],
    ['syncAccount', 'board_sync_account', () => boardClient.syncAccount('k:1', 'u'), { apiKey: 'k:1', username: 'u' }],
    ['history', 'board_history', () => boardClient.history('k:1'), { apiKey: 'k:1' }],
    ['storyParts', 'board_story_parts', () => boardClient.storyParts('k:1', 5), { apiKey: 'k:1', storyId: 5 }],
    ['storySkipped', 'board_story_skipped', () => boardClient.storySkipped('k:1', 5), { apiKey: 'k:1', storyId: 5 }],
    [
      'setStoryGap',
      'board_set_story_gap',
      () => boardClient.setStoryGap('k:1', 'u', 12),
      { apiKey: 'k:1', username: 'u', storyGapMinutes: 12 },
    ],
    [
      'createStory',
      'board_create_story',
      () => boardClient.createStory('k:1', { account: 'u', ttcBookId: 5, title: 't', settings }),
      { apiKey: 'k:1', input: { account: 'u', ttcBookId: 5, title: 't', settings } },
    ],
    [
      'updateSettings',
      'board_update_settings',
      () => boardClient.updateSettings('k:1', 7, settings),
      { apiKey: 'k:1', storyId: 7, settings },
    ],
    ['storyAction', 'board_story_action', () => boardClient.storyAction('k:1', 7, 'pause'), { apiKey: 'k:1', storyId: 7, action: 'pause' }],
    ['storyResync (ask)', 'board_story_resync', () => boardClient.storyResync('k:1', 7, 30), { apiKey: 'k:1', storyId: 7, from: 30 }],
    ['storyResync (cancel)', 'board_story_resync', () => boardClient.storyResync('k:1', 7, null), { apiKey: 'k:1', storyId: 7, from: null }],
    ['removeStory', 'board_remove_story', () => boardClient.removeStory('k:1', 7), { apiKey: 'k:1', storyId: 7 }],
    [
      'push',
      'board_push',
      () => boardClient.push('k:1', 7, 'files', originals),
      { apiKey: 'k:1', storyId: 7, sourceMode: 'files', originals },
    ],
  ];

  it.each(table)('%s calls %s with exactly its arguments', async (_name, command, run, args) => {
    invokeMock.mockResolvedValue({});
    await run();
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith(command, args);
  });

  it.each([
    ['an unknown endpoint', { status: 404, code: 'not_found', message: 'Không tìm thấy endpoint' }],
    ['a page that is not JSON', { status: 404, code: 'bad_response', message: 'Server nổi bảng trả dữ liệu không đọc được (HTTP 404).' }],
  ])('says an old server cannot repost, for %s', async (_name, rust) => {
    invokeMock.mockRejectedValue(rust);
    const err = await boardClient.storyResync('k:1', 7, 30).catch((e) => e);
    expect(err).toBeInstanceOf(BoardApiError);
    expect(err.code).toBe('resync_unsupported');
    expect(describeBoardError(err)).toBe('Server chưa hỗ trợ đăng lại từ chương: nhờ người quản lý server cập nhật.');
  });

  it('keeps the other refusals of a repost as they are', async () => {
    invokeMock.mockRejectedValue({ status: 400, code: 'not_on_ttc', message: 'Chương 500 chưa lên TTC' });
    const err = await boardClient.storyResync('k:1', 7, 500).catch((e) => e);
    expect([err.code, describeBoardError(err)]).toEqual(['not_on_ttc', 'Chương 500 chưa lên TTC']);
    // A story that is not there is still a 404 about the story.
    invokeMock.mockRejectedValue({ status: 404, code: 'not_found', message: 'Không tìm thấy truyện' });
    expect(await boardClient.storyResync('k:1', 7, 3).catch((e) => e.code)).toBe('not_found');
  });

  it('gives the list of the chapters the server leaves out', async () => {
    const list = [{ originalNo: 2, title: 'Lời tác giả', wordCount: 120, after: 1 }];
    invokeMock.mockResolvedValue(list);
    expect(await boardClient.storySkipped('k:1', 7)).toEqual(list);
  });

  it.each([
    ['an unknown endpoint', { status: 404, code: 'not_found', message: 'Không tìm thấy endpoint' }],
    ['a page that is not JSON', { status: 404, code: 'bad_response', message: 'Server nổi bảng trả dữ liệu không đọc được (HTTP 404).' }],
  ])('has no list from an old server, for %s', async (_name, rust) => {
    invokeMock.mockRejectedValue(rust);
    expect(await boardClient.storySkipped('k:1', 7)).toBeNull();
  });

  it.each([
    ['a story that is not there', { status: 404, code: 'not_found', message: 'Không tìm thấy truyện' }],
    ['a server in trouble', { status: 500, code: 'internal', message: 'Lỗi server' }],
  ])('keeps the other failures of the list, for %s', async (_name, rust) => {
    invokeMock.mockRejectedValue(rust);
    await expect(boardClient.storySkipped('k:1', 7)).rejects.toMatchObject(rust);
  });

  it('throws a BoardApiError built from the Rust error', async () => {
    invokeMock.mockRejectedValue({ status: 400, code: 'invalid_settings', message: 'm', details: { field: 'perTurn' } });
    const err = await boardClient.me('k:1').catch((e) => e);
    expect(err).toBeInstanceOf(BoardApiError);
    expect([err.status, err.code, err.details]).toEqual([400, 'invalid_settings', { field: 'perTurn' }]);
  });
});
