import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { StoryView } from '../board/types';
import type { TtcStory } from '../types';
import { BookCard } from './BookCard';

vi.mock('./ProxiedImage', () => ({ default: () => null }));

const BOOK = { id: 7, title: 'Truyện A', author: 'A', category: 'Tiên hiệp', total_chapters: 10, poster: '' } as TtcStory;
const onServer = (patch: Partial<StoryView> = {}) =>
  ({ ttcBookId: 7, status: 'running', accountStatus: 'ok', ...patch }) as StoryView;

function show(props: Partial<Parameters<typeof BookCard>[0]> = {}) {
  render(<BookCard book={BOOK} onEdit={vi.fn()} onResync={vi.fn()} onDelete={vi.fn()} {...props} />);
}
const badges = () => screen.queryAllByText(/Qua server|Đang chạy|Tạm dừng|Lỗi|Hết chương|Cần đăng nhập lại|Nổi bảng/).map((e) => e.textContent!.trim());

describe('BookCard: the type of the story', () => {
  it.each([
    ['truyen-dich', 'Dịch', 'Loại truyện: Truyện Dịch'],
    ['truyen-cv', 'Convert', 'Loại truyện: Truyện Convert'],
    ['sang-tac', 'Sáng tác', 'Loại truyện: Truyện Sáng Tác'],
  ])('labels %s as "%s"', (type, label, title) => {
    show({ book: { ...BOOK, type } });
    expect(screen.getByTitle(title).textContent).toBe(label);
  });

  it.each([null, undefined, '', 'loai-moi'])('has no label for the type %s', (type) => {
    show({ book: { ...BOOK, type } });
    expect(screen.queryByTitle(/Loại truyện/)).toBeNull();
  });
});

describe('BookCard: a story on the server', () => {
  it('shows nothing about the server for a story that is not there', () => {
    show();
    expect(badges()).toEqual([]);
  });

  it('shows only "Qua server" while the server is running it', () => {
    show({ boardStory: onServer() });
    expect(badges()).toEqual(['Qua server']);
  });

  it.each([
    ['paused', 'Tạm dừng'],
    ['error', 'Lỗi'],
    ['caught_up', 'Hết chương'],
  ] as const)('adds the status of a story that is %s', (status, text) => {
    show({ boardStory: onServer({ status }) });
    expect(badges()).toEqual(['Qua server', text]);
  });

  it('adds that the account must log in again, even for a running story', () => {
    show({ boardStory: onServer({ accountStatus: 'needs_login' }) });
    expect(badges()).toEqual(['Qua server', 'Cần đăng nhập lại']);
  });
});
