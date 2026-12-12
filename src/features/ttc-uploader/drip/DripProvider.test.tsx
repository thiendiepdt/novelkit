import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { SettingsProvider } from '@/features/settings/context/SettingsContext';
import { UploadQueueProvider } from '@/shared/context/UploadQueueContext';
import { storeSet } from '@/shared/utils/persistentStore';
import { BoardContext } from '../board/boardContextDefs';
import type { BoardEngine } from '../board/boardEngine';
import { DripProvider, useDrip } from './index';
import { DRIP_STORE_KEY } from './dripEngine';

const invoke = vi.fn<(command: string) => Promise<unknown>>(async (command) => {
  throw new Error(`not expected: ${command}`);
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string) => invoke(command) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
vi.mock('@/shared/utils/notify', () => ({ notifyUser: async () => {} }));

function Plans() {
  const { snapshot } = useDrip();
  return <p>{snapshot?.plans.map((p) => `${p.bookId}: ${p.status}, ${p.lastError ?? 'không lỗi'}`).join(' | ')}</p>;
}

describe('DripProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    const plan = { bookTitle: 'T', account: 'me', initialBatch: 0, status: 'running', priority: true };
    const plans = [{ ...plan, bookId: 7, createdAt: 1 }, { ...plan, bookId: 8, createdAt: 2 }];
    storeSet(DRIP_STORE_KEY, JSON.stringify({ plans }));
  });

  it('asks the server side for the lock of each story, also of one that is not in its list', async () => {
    // Launched with a lost answer: locked, and nowhere in the lists.
    const board = { lockReason: (bookId: number) => (bookId === 7 ? 'có thể đã ở trên server' : null), storyOf: () => undefined };
    render(
      <SettingsProvider>
        <UploadQueueProvider>
          <BoardContext.Provider value={{ engine: board as unknown as BoardEngine, snapshot: null }}>
            <DripProvider>
              <Plans />
            </DripProvider>
          </BoardContext.Provider>
        </UploadQueueProvider>
      </SettingsProvider>,
    );
    await waitFor(() =>
      expect(screen.getByText(/^7:/).textContent).toBe(
        '7: error, Truyện đang được đăng qua server nổi bảng | 8: error, Chưa chọn folder cho truyện này',
      ),
    );
    expect(invoke).not.toHaveBeenCalled();
  });
});
