import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BoardContext } from '../board/boardContextDefs';
import type { BoardEngine, BoardSnapshot } from '../board/boardEngine';
import type { BoardAlert } from '../board/boardState';
import { BoardAlerts } from './BoardAlerts';

const ACCOUNT: BoardAlert = {
  key: 'account:me',
  title: 'Cần đăng nhập lại TTC',
  body: 'Server nổi bảng không dùng được tài khoản Me nữa. Đăng nhập lại TTC trong NovelKit để server đăng tiếp.',
  username: 'me',
};
const STORY: BoardAlert = { key: 'story:12', title: 'Nổi bảng qua server đã dừng', body: '“Truyện A”: HTTP 500', bookId: 7 };

function show(alerts: BoardAlert[] | null) {
  const onRelogin = vi.fn();
  const onOpenBook = vi.fn();
  const snapshot = alerts && ({ alerts } as BoardSnapshot);
  const { container } = render(
    <BoardContext.Provider value={{ engine: {} as BoardEngine, snapshot }}>
      <BoardAlerts onRelogin={onRelogin} onOpenBook={onOpenBook} />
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
});
