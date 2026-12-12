import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BoardContext } from '../board/boardContextDefs';
import type { BoardEngine, BoardSnapshot } from '../board/boardEngine';
import type { BoardAlert } from '../board/boardState';
import type { StoryView } from '../board/types';
import { BoardAlerts } from './BoardAlerts';

const ACCOUNT: BoardAlert = {
  key: 'account:me',
  title: 'Cần đăng nhập lại TTC',
  body: 'Server nổi bảng không dùng được tài khoản Me nữa. Đăng nhập lại TTC trong NovelKit để server đăng tiếp.',
  username: 'me',
};
const STORY: BoardAlert = { key: 'story:12', title: 'Nổi bảng qua server đã dừng', body: '“Truyện A”: HTTP 500', bookId: 7 };

function show(
  alerts: BoardAlert[] | null,
  stories: Pick<StoryView, 'ttcBookId' | 'account'>[] = [{ ttcBookId: 7, account: 'me' }],
  opening: number | null = null,
) {
  const onRelogin = vi.fn();
  const onOpenBook = vi.fn();
  const snapshot = alerts && ({ alerts, stories } as BoardSnapshot);
  const { container } = render(
    <BoardContext.Provider value={{ engine: {} as BoardEngine, snapshot }}>
      <BoardAlerts account="me" opening={opening} onRelogin={onRelogin} onOpenBook={onOpenBook} />
    </BoardContext.Provider>,
  );
  return { container, onRelogin, onOpenBook };
}

describe('BoardAlerts', () => {
  it('shows nothing without alerts', () => {
    expect(show([]).container.innerHTML).toBe('');
  });

  it('shows nothing on the web, where there is no snapshot', () => {
    expect(show(null).container.innerHTML).toBe('');
  });

  it('lets the user log in again for an account alert', () => {
    const { onRelogin, onOpenBook } = show([ACCOUNT]);
    expect(screen.getByText(ACCOUNT.title)).toBeTruthy();
    expect(screen.getByText(ACCOUNT.body)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mở truyện' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập lại' }));
    expect(onRelogin).toHaveBeenCalledTimes(1);
    expect(onOpenBook).not.toHaveBeenCalled();
  });

  it('lets the user open the story for a story alert', () => {
    const { onRelogin, onOpenBook } = show([STORY]);
    expect(screen.getByText(STORY.title)).toBeTruthy();
    expect(screen.getByText(STORY.body)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Đăng nhập lại' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mở truyện' }));
    expect(onOpenBook).toHaveBeenCalledWith(7);
    expect(onRelogin).not.toHaveBeenCalled();
  });

  it('lists every alert, each with its own button', () => {
    show([ACCOUNT, STORY]);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Đăng nhập lại', 'Mở truyện']);
  });

  it('does not let the user open a story of another account, and says whose it is', () => {
    const { onOpenBook } = show([STORY], [{ ttcBookId: 7, account: 'other' }]);
    const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Mở truyện' });
    expect(open.disabled).toBe(true);
    expect(open.title).toBe('Truyện của tài khoản other');
    expect(screen.getByText('@other')).toBeTruthy();
    fireEvent.click(open);
    expect(onOpenBook).not.toHaveBeenCalled();
  });

  it('shows no account for a story of the active one', () => {
    show([STORY]);
    expect(screen.queryByText('@me')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Mở truyện' }).disabled).toBe(false);
  });

  it('limits its height and scrolls, so that many alerts never push the list away', () => {
    const { container } = show([ACCOUNT, STORY]);
    const box = container.firstElementChild!;
    expect(box.className).toContain('max-h-');
    expect(box.className).toContain('overflow-y-auto');
    expect(box.contains(screen.getByText(STORY.title))).toBe(true);
  });

  it('lets the user open the story of another alert while one is looked up', () => {
    const other: BoardAlert = { ...STORY, key: 'story:13', bookId: 8 };
    const stories = [{ ttcBookId: 7, account: 'me' }, { ttcBookId: 8, account: 'me' }];
    const { onOpenBook } = show([STORY, other], stories, 7);
    fireEvent.click(screen.getByRole('button', { name: 'Mở truyện' }));
    expect(onOpenBook.mock.calls).toEqual([[8]]);
  });

  it('shows that the story is being looked up, and does not take a second press', () => {
    const { onOpenBook } = show([STORY], [{ ttcBookId: 7, account: 'me' }], 7);
    const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Đang mở...' });
    expect(open.disabled).toBe(true);
    fireEvent.click(open);
    expect(onOpenBook).not.toHaveBeenCalled();
  });
});
