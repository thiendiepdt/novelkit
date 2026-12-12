import type { ComponentProps, ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SettingsProvider } from '@/features/settings/context/SettingsContext';
import { UploadQueueContext } from '@/shared/context/UploadQueueContext';
import type { UploadJob } from '@/shared/context/uploadQueueDefs';
import { BoardContext } from './board/boardContextDefs';
import type { BoardEngine, BoardSnapshot } from './board/boardEngine';
import type { StoryView } from './board/types';
import type { BoardAlerts, BoardBookControls, UploadToolbar } from './components';
import { DripContext } from './drip/dripContextDefs';
import type { DripSnapshot } from './drip/dripEngine';
import type { TtcStory } from './types';
import TtcUploaderPage from './TtcUploaderPage';

vi.mock('@/shared/utils/platform', () => ({ isTauri: () => true }));
const fetchAllBooks = vi.fn<(status: string) => Promise<TtcStory[]>>(async () => []);
vi.mock('./utils/ttcLists', () => ({ fetchAllBooks: (status: string) => fetchAllBooks(status) }));
const addAccount = vi.fn();
vi.mock('./hooks/useTtcAuth', () => ({
  useTtcAuth: () => ({ active: { username: 'me', displayName: 'Me', needsLogin: false, loggedInAt: 1 }, accounts: [], addAccount }),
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
    BookCard: ({ book, onResync, boardStory }: { book: TtcStory; onResync: (book: TtcStory) => void; boardStory?: StoryView }) => (
      <>
        <button onClick={() => onResync(book)}>{book.title}</button>
        <p data-testid="card">{boardStory ? `server ${boardStory.status}` : 'no server'}</p>
      </>
    ),
    BoardAlerts: ({ account, onRelogin, onOpenBook }: ComponentProps<typeof BoardAlerts>) => (
      <>
        <p data-testid="alerts-account">{account}</p>
        <button onClick={onRelogin}>đăng nhập lại</button>
        <button onClick={() => onOpenBook(7)}>mở truyện 7</button>
        <button onClick={() => onOpenBook(9)}>mở truyện 9</button>
      </>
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
  stories?: Pick<StoryView, 'ttcBookId' | 'status' | 'title'>[];
}

function open(first: World = {}) {
  const refresh = vi.fn(async () => {});
  const App = ({ lock = null, plans = [], job, stories = [] }: World) => (
    <SettingsProvider>
      <UploadQueueContext.Provider
        value={{ jobs: [], getJobForBook: () => job } as unknown as ComponentProps<typeof UploadQueueContext.Provider>['value']}
      >
        <BoardContext.Provider
          value={{ engine: { refresh, lockReason: () => lock } as unknown as BoardEngine, snapshot: { stories } as unknown as BoardSnapshot }}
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

const card = () => screen.getByTestId('card').textContent;

const PLAN = { bookId: 7, status: 'running' };
const LOCK = 'trên server';

describe('TtcUploaderPage: how the open story is published', () => {
  beforeEach(() => {
    localStorage.clear();
    addAccount.mockClear();
    fetchAllBooks.mockReset();
    fetchAllBooks.mockResolvedValue([]);
  });

  it('gives the alerts the active account', () => {
    open();
    expect(screen.getByTestId('alerts-account').textContent).toBe('me');
  });

  it('looks for the story of an alert over all statuses when it is not in the loaded list, and opens it', async () => {
    const { refresh } = open({ stories: [{ ttcBookId: 9, status: 'error', title: 'Truyện Chín' }] });
    fetchAllBooks.mockResolvedValue([{ id: 9, title: 'Truyện Chín' } as TtcStory]);
    click('mở truyện 9');
    await act(() => Promise.resolve());
    expect(fetchAllBooks).toHaveBeenCalledWith('ongoing,full,paused');
    expect(toolbar()).toBe('now | null');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('says so in the list when TTC does not return the story of an alert', async () => {
    open({ stories: [{ ttcBookId: 9, status: 'error', title: 'Truyện Chín' }] });
    click('mở truyện 9');
    await act(() => Promise.resolve());
    expect(screen.getByRole('alert').textContent).toContain('Không tìm thấy truyện “Truyện Chín” trên TTC');
    expect(screen.queryByTestId('toolbar')).toBeNull();
  });

  it('says why the lookup failed', async () => {
    open({ stories: [{ ttcBookId: 9, status: 'error', title: 'Truyện Chín' }] });
    fetchAllBooks.mockRejectedValue(new Error('HTTP 502'));
    click('mở truyện 9');
    await act(() => Promise.resolve());
    expect(screen.getByRole('alert').textContent).toContain('HTTP 502');
  });

  it('does not ask TTC for a story that is in the loaded list', () => {
    open();
    click('mở truyện 7');
    expect(fetchAllBooks).not.toHaveBeenCalled();
  });

  it('gives each card the story the server has of its book', () => {
    const { show } = open();
    expect(card()).toBe('no server');
    show({ stories: [{ ttcBookId: 7, status: 'paused', title: 'Truyện A' }] });
    expect(card()).toBe('server paused');
    show({ stories: [{ ttcBookId: 8, status: 'paused', title: 'Truyện B' }] });
    expect(card()).toBe('no server');
  });

  it('logs in again from an alert, and opens the story of an alert', () => {
    const { refresh } = open();
    click('đăng nhập lại');
    expect(addAccount).toHaveBeenCalledTimes(1);
    click('mở truyện 7');
    expect(toolbar()).toBe('now | null');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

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
