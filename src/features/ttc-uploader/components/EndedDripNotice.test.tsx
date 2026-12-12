import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { BoardContext } from '../board/boardContextDefs';
import type { BoardEngine } from '../board/boardEngine';
import { EndedDripNotice, EndedDripReminder } from './EndedDripNotice';

const notifyUser = vi.fn<(title: string, body: string) => Promise<void>>(async () => {});
vi.mock('@/shared/utils/notify', () => ({ notifyUser: (title: string, body: string) => notifyUser(title, body) }));

const KEY = 'nk_ttc_drip';
/** As version 1.8 saved it. */
const plan = (bookId: number, patch: object = {}) => ({
  bookId, bookTitle: `Truyện ${bookId}`, account: 'me', initialBatch: 100, status: 'running', createdAt: 1, ...patch,
});
const save = (...plans: object[]) =>
  localStorage.setItem(KEY, JSON.stringify({ intervalMinutes: 5, lastTurnAt: 1, history: [], plans }));

function show({ locked = [], opening = null }: { locked?: number[]; opening?: number | null } = {}) {
  const onOpenBook = vi.fn();
  const engine = { lockReason: (id: number) => (locked.includes(id) ? 'trên server' : null) } as unknown as BoardEngine;
  const { container, unmount } = render(
    <BoardContext.Provider value={{ engine, snapshot: null }}>
      <EndedDripNotice account="me" opening={opening} onOpenBook={onOpenBook} />
    </BoardContext.Provider>,
  );
  return { onOpenBook, container, unmount };
}
const rows = () => screen.queryAllByRole('listitem').map((li) => li.textContent);
const openButtons = () => screen.queryAllByRole<HTMLButtonElement>('button', { name: /Mở truyện|Đang mở/ });

beforeEach(() => {
  localStorage.clear();
  notifyUser.mockClear();
});

describe('EndedDripNotice', () => {
  it.each([
    ['nothing was ever saved', () => {}],
    ['there is no plan left', () => save()],
    ['the saved value cannot be read', () => localStorage.setItem(KEY, '{oops')],
    ['the saved value has another shape', () => localStorage.setItem(KEY, '{"plans":[null,{"bookId":"7"}]}')],
    ['the saved value is null', () => localStorage.setItem(KEY, 'null')],
  ])('shows nothing when %s', (_name, prepare) => {
    prepare();
    expect(show().container.textContent).toBe('');
  });

  it('lists every story whose plan ended, whatever its status, with how far it got', () => {
    save(
      plan(7, { ttcChapters: 120, localChapters: 300 }),
      plan(8, { status: 'paused', ttcChapters: 40 }),
      plan(9, { status: 'error' }),
      // TTC ahead of the folder
      plan(10, { ttcChapters: 12, localChapters: 10 }),
      // Not a number when it was saved
      plan(11, { ttcChapters: null, localChapters: null }),
    );
    show();
    expect(screen.getByText(/5 truyện dưới đây không còn tự đăng chương/)).toBeTruthy();
    expect(rows()).toEqual([
      expect.stringContaining('Truyện 7 · đã đăng 120/300 chương'),
      expect.stringContaining('Truyện 8 · TTC có 40 chương'),
      expect.stringContaining('Truyện 9 · chưa rõ đã đăng tới đâu'),
      expect.stringContaining('Truyện 10 · đã đăng 10/10 chương'),
      expect.stringContaining('Truyện 11 · chưa rõ đã đăng tới đâu'),
    ]);
  });

  it('opens a story of this account by its id and title, not one of another account', () => {
    save(plan(7), plan(8, { account: 'other' }));
    const { onOpenBook } = show();
    expect(openButtons().map((b) => b.disabled)).toEqual([false, true]);
    expect(rows()[1]).toContain('@other');
    fireEvent.click(openButtons()[0]);
    expect(onOpenBook).toHaveBeenCalledExactlyOnceWith(7, 'Truyện 7');
  });

  it('waits on the story being looked up', () => {
    save(plan(7), plan(8));
    show({ opening: 7 });
    expect(openButtons().map((b) => [b.textContent, b.disabled])).toEqual([['Đang mở...', true], ['Mở truyện', false]]);
  });

  it('says which stories are on the server by now, and counts only the others', () => {
    save(plan(7), plan(8));
    show({ locked: [7] }).unmount();
    show({ locked: [7] });
    expect(rows()[0]).toContain('Đã qua server');
    expect(rows()[1]).not.toContain('Đã qua server');
    expect(screen.getByText(/1 truyện dưới đây không còn tự đăng chương/)).toBeTruthy();
  });

  it('only asks to be dismissed once every story is on the server', () => {
    save(plan(7), plan(8));
    show({ locked: [7, 8] });
    expect(screen.getByText(/đều đã qua server/)).toBeTruthy();
    expect(screen.queryByText(/không còn tự đăng chương/)).toBeNull();
  });

  it('warns that the other ways post all the rest at once', () => {
    save(plan(7));
    show();
    expect(screen.getByText(/“Đăng ngay” và “Quét chương mới” đăng hết phần còn lại một lượt/)).toBeTruthy();
  });

  it('stays until dismissed, then never comes back', () => {
    save(plan(7));
    show().unmount();
    const { container } = show();
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Đã hiểu' }));
    expect(container.textContent).toBe('');
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('EndedDripReminder', () => {
  const start = (locked: number[] = []) =>
    render(
      <StrictMode>
        <BoardContext.Provider
          value={{ engine: { lockReason: (id: number) => (locked.includes(id) ? 'trên server' : null) } as unknown as BoardEngine, snapshot: null }}
        >
          <EndedDripReminder />
        </BoardContext.Provider>
      </StrictMode>,
    );

  it('sends one desktop notification per start of the app while the notice was not dismissed', () => {
    save(plan(7), plan(8));
    start();
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(notifyUser.mock.calls[0][1]).toContain('2 truyện');
    start([7]);
    expect(notifyUser).toHaveBeenCalledTimes(2);
    expect(notifyUser.mock.calls[1][1]).toContain('1 truyện');
  });

  it('is quiet without a plan, once dismissed, and when every story is on the server', () => {
    save();
    start();
    save(plan(7));
    start([7]);
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Đã hiểu' }));
    start();
    expect(notifyUser).not.toHaveBeenCalled();
  });
});
