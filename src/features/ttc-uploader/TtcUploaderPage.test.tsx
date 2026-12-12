import type { ComponentProps, ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SettingsProvider } from '@/features/settings/context/SettingsContext';
import { UploadQueueContext } from '@/shared/context/UploadQueueContext';
import type { UploadJob } from '@/shared/context/uploadQueueDefs';
import { BoardContext } from './board/boardContextDefs';
import type { BoardEngine, BoardSnapshot } from './board/boardEngine';
import type { BoardBookControls, UploadToolbar } from './components';
import { DripContext } from './drip/dripContextDefs';
import type { DripSnapshot } from './drip/dripEngine';
import type { TtcStory } from './types';
import TtcUploaderPage from './TtcUploaderPage';

vi.mock('@/shared/utils/platform', () => ({ isTauri: () => true }));
vi.mock('./hooks/useTtcAuth', () => ({
  useTtcAuth: () => ({ active: { username: 'me', displayName: 'Me', needsLogin: false, loggedInAt: 1 }, accounts: [] }),
}));
const BOOK = { id: 7, title: 'Truyện A' } as TtcStory;
vi.mock('./hooks/useTtcBooks', () => ({ useTtcBooks: () => ({ allBooks: [BOOK], booksLimit: 20, currentPage: 1 }) }));
vi.mock('./hooks/useBookTabs', () => ({ useBookTabs: () => ({ visible: [BOOK], tab: 'all' }) }));
vi.mock('./hooks/useTtcChapters', () => ({
  useTtcChapters: () => ({ resetState: () => {}, fetchRemoteChapters: () => {}, chapters: [], remoteChapters: [] }),
}));

/** Only what this page decides is looked at: the mode of the story, its lock, and the controls. */
vi.mock('./components', async (original) => {
  const none = Object.fromEntries(Object.keys(await original<object>()).map((name) => [name, () => null]));
  return {
    ...none,
    BookCard: ({ book, onResync }: { book: TtcStory; onResync: (book: TtcStory) => void }) => (
      <button onClick={() => onResync(book)}>{book.title}</button>
    ),
    BookDetailHeader: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>Quay lại</button>,
    UploadToolbar: ({ uploadMode, uploadModeLock, onUploadModeChange, modeControls }: ComponentProps<typeof UploadToolbar>) => (
      <>
        <p data-testid="toolbar">{`${uploadMode} | ${uploadModeLock}`}</p>
        <button onClick={() => onUploadModeChange('server')}>chọn server</button>
        {modeControls as ReactNode}
      </>
    ),
    DripBookControls: () => <p data-testid="controls">drip</p>,
    BoardBookControls: ({ book, account, uploadBusy }: ComponentProps<typeof BoardBookControls>) => (
      <p data-testid="controls">{`server ${book.id} ${account} ${uploadBusy}`}</p>
    ),
  };
});

interface World {
  lock?: string | null;
  plans?: { bookId: number; status: string }[];
  job?: Pick<UploadJob, 'status' | 'silent'>;
}

function open(first: World = {}) {
  const refresh = vi.fn(async () => {});
  const App = ({ lock = null, plans = [], job }: World) => (
    <SettingsProvider>
      <UploadQueueContext.Provider
        value={{ jobs: [], getJobForBook: () => job } as unknown as ComponentProps<typeof UploadQueueContext.Provider>['value']}
      >
        <BoardContext.Provider
          value={{ engine: { refresh, lockReason: () => lock } as unknown as BoardEngine, snapshot: { stories: [] } as unknown as BoardSnapshot }}
        >
          <DripContext.Provider value={{ engine: null, snapshot: { plans } as unknown as DripSnapshot }}>
            <TtcUploaderPage />
          </DripContext.Provider>
        </BoardContext.Provider>
      </UploadQueueContext.Provider>
    </SettingsProvider>
  );
  const { rerender } = render(<App {...first} />);
  return { refresh, show: (world: World) => act(() => rerender(<App {...world} />)) };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const toolbar = () => screen.getByTestId('toolbar').textContent;
const controls = () => screen.queryByTestId('controls')?.textContent;

const PLAN = { bookId: 7, status: 'running' };
const LOCK = 'trên server';

describe('TtcUploaderPage: how the open story is published', () => {
  beforeEach(() => localStorage.clear());

  it('asks the server once each time a story is opened', () => {
    const { refresh, show } = open();
    expect(refresh).not.toHaveBeenCalled();
    click('Truyện A');
    expect(refresh).toHaveBeenCalledTimes(1);
    show({ lock: LOCK });
    click('chọn server');
    expect(refresh).toHaveBeenCalledTimes(1);
    click('Quay lại');
    click('Truyện A');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('is in server mode for as long as the server side locks the story, in its list or not', () => {
    const { show } = open();
    click('Truyện A');
    expect(toolbar()).toBe('now | null');
    show({ lock: LOCK });
    expect(toolbar()).toBe(`server | ${LOCK}`);
    expect(controls()).toBe('server 7 me false');
    // Before any other reason.
    show({ lock: LOCK, plans: [PLAN], job: { status: 'uploading' } });
    expect(toolbar()).toBe(`server | ${LOCK}`);
    show({});
    expect(toolbar()).toBe('now | null');
  });

  it('keeps the two other ways as they were', () => {
    const { show } = open({ plans: [PLAN] });
    click('Truyện A');
    expect(toolbar()).toBe('drip | Truyện đang nổi bảng: bấm "Dừng hẳn" để quay về đăng ngay');
    expect(controls()).toBe('drip');
    show({ job: { status: 'pending' } });
    expect(toolbar()).toBe('now | Truyện đang có tiến trình upload thường, chờ nó xong hoặc hủy nó trước');
    show({ job: { status: 'done' } });
    expect(toolbar()).toBe('now | null');
  });

  it('tells the server controls about every upload of the story, those of a drip plan just stopped included', () => {
    const { show } = open();
    click('Truyện A');
    click('chọn server');
    expect([toolbar(), controls()]).toEqual(['server | null', 'server 7 me false']);
    show({ job: { status: 'uploading', silent: true } });
    expect([toolbar(), controls()]).toEqual(['server | null', 'server 7 me true']);
    show({ job: { status: 'error' } });
    expect(controls()).toBe('server 7 me false');
  });
});
