import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BoardApiError } from './types';
import { boardClient, describeBoardError } from './client';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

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

  it('passes the key and arguments to the command', async () => {
    invokeMock.mockResolvedValue({ id: 1, name: 'a', email: null, role: 'uploader' });
    await boardClient.me('k:1');
    expect(invokeMock).toHaveBeenCalledWith('board_me', { apiKey: 'k:1' });
    invokeMock.mockResolvedValue({ deleted: true });
    await boardClient.removeStory('k:1', 7);
    expect(invokeMock).toHaveBeenLastCalledWith('board_remove_story', { apiKey: 'k:1', storyId: 7 });
  });

  it('throws a BoardApiError built from the Rust error', async () => {
    invokeMock.mockRejectedValue({ status: 400, code: 'invalid_settings', message: 'm', details: { field: 'perTurn' } });
    const err = await boardClient.me('k:1').catch((e) => e);
    expect(err).toBeInstanceOf(BoardApiError);
    expect([err.status, err.code, err.details]).toEqual([400, 'invalid_settings', { field: 'perTurn' }]);
  });
});
