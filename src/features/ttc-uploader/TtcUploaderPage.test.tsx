import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SettingsProvider } from '@/features/settings/context/SettingsContext';
import { UploadQueueContext } from '@/shared/context/UploadQueueContext';
import type { UploadJob } from '@/shared/context/uploadQueueDefs';
import { BoardContext } from './board/boardContextDefs';
import type { BoardEngine, BoardSnapshot } from './board/boardEngine';
import type { StoryView } from './board/types';
import type { BoardAlerts, BoardBookControls, BoardModal, BookListActions, EndedDripNotice, ServerComparisonTable, UploadToolbar } from './components';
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
let tab = 'all';
vi.mock('./hooks/useBookTabs', () => ({ useBookTabs: () => ({ visible: [BOOK], tab }) }));
vi.mock('./hooks/useTtcChapters', () => ({
  useTtcChapters: () => ({ resetState: () => {}, fetchRemoteChapters: () => {}, chapters: [], skippedChapters: [], remoteChapters: [], allRemoteChapters: [], fetchAllRemoteChapters: () => {} }),
}));

/** Only what this page decides is looked at: the mode of the story, its lock, and the controls. */
vi.mock('./components', async (original) => {
  const none = Object.fromEntries(Object.keys(await original<object>()).map((name) => [name, () => null]));
  return {
    ...none,
    BookCard: ({ book, onResync, onEdit, boardStory, note }: { note?: ReactNode; book: TtcStory; onResync: (book: TtcStory) => void; onEdit: (id: number) => void; boardStory?: StoryView }) => (
      <>
        <button onClick={() => onResync(book)}>{book.title}</button>
        <button onClick={() => onEdit(book.id)}>sửa</button>
        <p data-testid="card">{boardStory ? `server ${boardStory.status}` : 'no server'}</p>
        <div data-testid="note">{note}</div>
      </>
    ),
    BoardAlerts: ({ account, opening, onRelogin, onOpenBook }: ComponentProps<typeof BoardAlerts>) => (
      <>
        <p data-testid="alerts-account">{account}</p>
        <button onClick={onRelogin}>đăng nhập lại</button>
        <button onClick={() => onOpenBook(7)}>mở truyện 7</button>
        {[9, 10].map((id) => (
          <button key={id} disabled={opening === id} onClick={() => onOpenBook(id)}>
            {opening === id ? 'Đang mở...' : `mở truyện ${id}`}
          </button>
        ))}
      </>
    ),
    BookListActions: ({ onOpenBoard, boardRunning, boardTotal }: ComponentProps<typeof BookListActions>) => (
      <button onClick={onOpenBoard}>{`Nổi bảng ${boardRunning}/${boardTotal}`}</button>
    ),
    BoardModal: ({ account, onClose, onOpenBook }: ComponentProps<typeof BoardModal>) => (
      <div role="dialog" aria-label={`nổi bảng của ${account}`}>
        <button onClick={onClose}>đóng nổi bảng</button>
        <button onClick={() => onOpenBook(7)}>theo dõi 7</button>
        <button onClick={() => onOpenBook(12)}>theo dõi 12</button>
      </div>
    ),
    ChapterTable: () => <p data-testid="tab">TTC</p>,
    ResyncComparisonTable: () => <p data-testid="tab">máy</p>,
    ServerComparisonTable: ({ story, account }: ComponentProps<typeof ServerComparisonTable>) => (
      <p data-testid="tab">{`server ${story.ttcBookId} ${account}`}</p>
    ),
    EndedDripNotice: ({ account, opening, onOpenBook }: ComponentProps<typeof EndedDripNotice>) => (
      <button disabled={opening === 11} onClick={() => onOpenBook(11, 'Truyện Mười Một')}>
        {`truyện nổi bảng cũ của ${account}`}
      </button>
    ),
    BookDetailHeader: ({ book, onBack }: { book: TtcStory; onBack: () => void }) => (
      <>
        <p data-testid="open-book">{book.title}</p>
        <button onClick={onBack}>Quay lại</button>
      </>
    ),
    UploadToolbar: ({ uploadMode, uploadModeLock, onUploadModeChange, serverControls }: ComponentProps<typeof UploadToolbar>) => (
      <>
        <p data-testid="toolbar">{`${uploadMode} | ${uploadModeLock}`}</p>
        <button onClick={() => onUploadModeChange('server')}>chọn server</button>
        {uploadMode === 'server' && (serverControls as ReactNode)}
      </>
    ),
    BoardBookControls: ({ book, account, uploadBusy }: ComponentProps<typeof BoardBookControls>) => (
      <p data-testid="controls">{`server ${book.id} ${account} ${uploadBusy}`}</p>
    ),
  };
});

interface World {
  lock?: string | null;
  job?: Pick<UploadJob, 'status'>;
  stories?: (Pick<StoryView, 'ttcBookId' | 'status' | 'title'> & Partial<StoryView>)[];
}

function open(first: World = {}) {
  const refresh = vi.fn(async () => {});
  const App = ({ lock = null, job, stories = [] }: World) => (
    <SettingsProvider>
      <UploadQueueContext.Provider
        value={{ jobs: [], getJobForBook: () => job } as unknown as ComponentProps<typeof UploadQueueContext.Provider>['value']}
      >
        <BoardContext.Provider
          value={{ engine: { refresh, lockReason: () => lock } as unknown as BoardEngine, snapshot: { stories } as unknown as BoardSnapshot }}
        >
          <TtcUploaderPage />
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

const LOCK = 'trên server';

describe('TtcUploaderPage: how the open story is published', () => {
  beforeEach(() => {
    tab = 'all';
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

  /** A lookup that stays open until `finish` says what TTC returns. */
  function slowLookup() {
    let finish!: (books: TtcStory[]) => void;
    fetchAllBooks.mockReturnValueOnce(new Promise<TtcStory[]>((resolve) => { finish = resolve; }));
    return (books: TtcStory[]) => act(async () => finish(books));
  }
  const NINE = { id: 9, title: 'Truyện Chín' } as TtcStory;
  const withNine = { stories: [{ ttcBookId: 9, status: 'error' as const, title: 'Truyện Chín' }] };

  it('shows that a lookup runs, and does one lookup for two presses', async () => {
    open(withNine);
    const finish = slowLookup();
    click('mở truyện 9');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Đang mở...' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Đang mở...' }));
    expect(fetchAllBooks).toHaveBeenCalledTimes(1);
    await finish([NINE]);
    expect(screen.getByTestId('open-book').textContent).toBe('Truyện Chín');
    expect(screen.queryByRole('button', { name: 'Đang mở...' })).toBeNull();
  });

  const TEN = { id: 10, title: 'Truyện Mười' } as TtcStory;
  const withTen = { stories: [...withNine.stories, { ttcBookId: 10, status: 'error' as const, title: 'Truyện Mười' }] };

  it('looks up the story of another alert instead when it is pressed meanwhile', async () => {
    open(withTen);
    const finishNine = slowLookup();
    const finishTen = slowLookup();
    click('mở truyện 9');
    click('mở truyện 10');
    expect(fetchAllBooks).toHaveBeenCalledTimes(2);
    // The button that waits is the one pressed last; the other can be pressed again.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'mở truyện 9' }).disabled).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Đang mở...' }).disabled).toBe(true);

    await finishNine([NINE, TEN]);
    expect(screen.queryByTestId('open-book')).toBeNull();
    expect(screen.getByRole('button', { name: 'Đang mở...' })).toBeTruthy();
    await finishTen([NINE, TEN]);
    expect(screen.getByTestId('open-book').textContent).toBe('Truyện Mười');
  });

  it('says nothing about a lookup that was replaced, also when it fails last', async () => {
    open(withTen);
    let failNine!: (e: unknown) => void;
    fetchAllBooks.mockReturnValueOnce(new Promise<TtcStory[]>((_, reject) => { failNine = reject; }));
    const finishTen = slowLookup();
    click('mở truyện 9');
    click('mở truyện 10');
    await finishTen([]);
    expect(screen.getByRole('alert').textContent).toContain('Truyện Mười');
    await act(async () => failNine(new Error('HTTP 502')));
    expect(screen.getByRole('alert').textContent).toContain('Truyện Mười');
    expect(screen.queryByRole('button', { name: 'Đang mở...' })).toBeNull();
  });

  it('keeps the error of the last lookup until another one starts', async () => {
    open(withTen);
    click('mở truyện 9');
    await act(() => Promise.resolve());
    expect(screen.getByRole('alert').textContent).toContain('Truyện Chín');
    const finish = slowLookup();
    click('mở truyện 10');
    expect(screen.queryByRole('alert')).toBeNull();
    await finish([]);
    expect(screen.getByRole('alert').textContent).toContain('Truyện Mười');
  });

  it('leaves the story the user opened meanwhile open, and says nothing', async () => {
    open(withNine);
    const finish = slowLookup();
    click('mở truyện 9');
    click('Truyện A');
    await finish([NINE]);
    expect(screen.getByTestId('open-book').textContent).toBe('Truyện A');
  });

  it('leaves a modal that was opened meanwhile alone, and says nothing when TTC has not the story', async () => {
    open(withNine);
    const finish = slowLookup();
    click('mở truyện 9');
    click('sửa');
    await finish([NINE]);
    expect(screen.queryByTestId('open-book')).toBeNull();
    const finishMissing = slowLookup();
    click('mở truyện 9');
    click('Truyện A');
    await finishMissing([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not say that a lookup failed after the user went elsewhere', async () => {
    open(withNine);
    let fail!: (e: unknown) => void;
    fetchAllBooks.mockReturnValueOnce(new Promise<TtcStory[]>((_, reject) => { fail = reject; }));
    click('mở truyện 9');
    click('Truyện A');
    await act(async () => fail(new Error('HTTP 502')));
    expect(screen.queryByRole('alert')).toBeNull();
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

  describe('while a story locked by the server side is open', () => {
    const MINUTE = 60_000;
    let hidden = false;
    beforeEach(() => {
      hidden = false;
      vi.useFakeTimers();
      vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });
    const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

    it('asks the server every minute: it may be posting right now', () => {
      const { refresh } = open({ lock: LOCK });
      pass(5 * MINUTE);
      expect(refresh).not.toHaveBeenCalled();
      click('Truyện A');
      expect(refresh).toHaveBeenCalledTimes(1);
      pass(MINUTE - 1);
      expect(refresh).toHaveBeenCalledTimes(1);
      pass(1);
      expect(refresh).toHaveBeenCalledTimes(2);
      pass(2 * MINUTE);
      expect(refresh).toHaveBeenCalledTimes(4);
    });

    it('asks nothing while the window is hidden, and goes on when it is back', () => {
      const { refresh } = open({ lock: LOCK });
      click('Truyện A');
      hidden = true;
      pass(10 * MINUTE);
      expect(refresh).toHaveBeenCalledTimes(1);
      hidden = false;
      pass(MINUTE);
      expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('stops when the story is closed or unlocked, and starts when it is locked', () => {
      const { refresh, show } = open({ lock: LOCK });
      click('Truyện A');
      click('Quay lại');
      pass(10 * MINUTE);
      expect(refresh).toHaveBeenCalledTimes(1);

      click('Truyện A');
      show({ lock: null });
      pass(10 * MINUTE);
      expect(refresh).toHaveBeenCalledTimes(2);
      show({ lock: LOCK });
      pass(MINUTE);
      expect(refresh).toHaveBeenCalledTimes(3);
    });
  });

  it('opens a story of the ended drips, or names it when TTC has it no more', async () => {
    open();
    const fromNotice = () => click('truyện nổi bảng cũ của me');
    fromNotice();
    await act(() => Promise.resolve());
    expect(screen.getByRole('alert').textContent).toContain('Không tìm thấy truyện “Truyện Mười Một” trên TTC');
    fetchAllBooks.mockResolvedValue([{ id: 11, title: 'Tên mới' } as TtcStory]);
    fromNotice();
    await act(() => Promise.resolve());
    expect(screen.getByTestId('open-book').textContent).toBe('Tên mới');
    expect(toolbar()).toBe('now | null');
  });

  it('follows the stories on the server from the list, and opens one of them, listed here or not', async () => {
    const stories = [{ ttcBookId: 7, status: 'running', title: 'Truyện A' }, { ttcBookId: 12, status: 'paused', title: 'Truyện B' }] as const;
    open({ stories: [...stories] });
    const dialog = () => screen.queryByRole('dialog', { name: 'nổi bảng của me' });
    expect(dialog()).toBeNull();
    click('Nổi bảng 1/2');
    click('đóng nổi bảng');
    expect(dialog()).toBeNull();

    click('Nổi bảng 1/2');
    click('theo dõi 7');
    expect(screen.getByTestId('open-book').textContent).toBe('Truyện A');
    click('Quay lại');
    expect(dialog()).toBeNull();

    // Not in the loaded list: looked up on TTC, which closing the window must not stop.
    fetchAllBooks.mockResolvedValue([{ id: 12, title: 'Truyện B' } as TtcStory]);
    click('Nổi bảng 1/2');
    click('theo dõi 12');
    expect(dialog()).toBeNull();
    await act(() => Promise.resolve());
    expect(screen.getByTestId('open-book').textContent).toBe('Truyện B');
  });

  it('shows how far the server is on the cards of the "Nổi bảng" tab only', () => {
    const stories = [
      { ttcBookId: 7, status: 'error', title: 'Truyện A', originalsOnTtc: 12, originalsTotal: 30, lastError: 'TTC trả HTTP 500' },
    ] as const;
    const { show } = open({ stories: [...stories] });
    const note = () => screen.getByTestId('note').textContent;
    expect(note()).toBe('');
    tab = 'board';
    show({ stories: [...stories] });
    expect(note()).toBe('12/30 chương gốc đã lên TTCTTC trả HTTP 500');
  });

  it('drops the lookup of an alert when the window is opened meanwhile', async () => {
    open({ stories: [{ ttcBookId: 9, status: 'error', title: 'Truyện Chín' }] });
    fetchAllBooks.mockResolvedValue([{ id: 9, title: 'Truyện Chín' } as TtcStory]);
    click('mở truyện 9');
    click('Nổi bảng 0/1');
    await act(() => Promise.resolve());
    expect(screen.queryByTestId('open-book')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'nổi bảng của me' })).toBeTruthy();
  });

  it('is in server mode for as long as the server side locks the story, in its list or not', () => {
    const { show } = open();
    click('Truyện A');
    expect(toolbar()).toBe('now | null');
    show({ lock: LOCK });
    expect(toolbar()).toBe(`server | ${LOCK}`);
    expect(controls()).toBe('server 7 me false');
    // Before any other reason.
    show({ lock: LOCK, job: { status: 'uploading' } });
    expect(toolbar()).toBe(`server | ${LOCK}`);
    show({});
    expect(toolbar()).toBe('now | null');
  });

  it('stays with the upload of the story while it waits or runs', () => {
    const { show } = open({ job: { status: 'pending' } });
    click('Truyện A');
    expect(toolbar()).toBe('now | Truyện đang có tiến trình upload, chờ nó xong hoặc hủy nó trước');
    expect(controls()).toBeUndefined();
    show({ job: { status: 'done' } });
    expect(toolbar()).toBe('now | null');
  });

  it('has a tab to compare the server with TTC for as long as the story is listed there', () => {
    const { show } = open();
    const tab = () => screen.getByTestId('tab').textContent;
    const compare = () => screen.queryByRole('button', { name: 'So sánh server & TTC' });
    click('Truyện A');
    expect([tab(), compare()]).toEqual(['TTC', null]);
    // Locked without being listed: there is nothing to ask the server about.
    show({ lock: LOCK });
    expect(compare()).toBeNull();

    const stories = [{ ttcBookId: 7, status: 'running', title: 'Truyện A' }] as const;
    show({ lock: LOCK, stories: [...stories] });
    expect(tab()).toBe('TTC');
    click('So sánh server & TTC');
    expect(tab()).toBe('server 7 me');
    // Taken off the server: back to a tab that exists.
    show({});
    expect([tab(), compare()]).toEqual(['TTC', null]);
  });

  it('tells the server controls about the upload of the story', () => {
    const { show } = open();
    click('Truyện A');
    click('chọn server');
    expect([toolbar(), controls()]).toEqual(['server | null', 'server 7 me false']);
    show({ job: { status: 'uploading' } });
    expect([toolbar(), controls()]).toEqual([
      'server | Truyện đang có tiến trình upload, chờ nó xong hoặc hủy nó trước',
      'server 7 me true',
    ]);
    show({ job: { status: 'error' } });
    expect(controls()).toBe('server 7 me false');
  });
});
