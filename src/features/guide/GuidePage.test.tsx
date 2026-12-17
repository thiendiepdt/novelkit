import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GuidePage from './GuidePage';
import { TOPICS } from './topics';

const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/huong-dan/:topic?" element={<GuidePage />} />
      </Routes>
    </MemoryRouter>,
  );
const heading = () => screen.getByRole('heading', { level: 1 }).textContent;

describe('GuidePage', () => {
  it.each([['/huong-dan'], ['/huong-dan/khong-co']])('opens the first topic at %s', (path) => {
    open(path);
    expect(heading()).toBe(TOPICS[0].title);
  });

  it('goes from topic to topic, by the list and by the links at the end', () => {
    open('/huong-dan');
    const list = within(screen.getByRole('navigation', { name: 'Các bài hướng dẫn' }));
    expect(list.getAllByRole('link').map((a) => a.textContent?.trim())).toEqual(TOPICS.map((t) => t.title));
    fireEvent.click(list.getByRole('link', { name: 'Nổi bảng qua server' }));
    expect(heading()).toBe('Nổi bảng qua server');
    expect(list.getByRole('link', { current: 'page' }).textContent?.trim()).toBe('Nổi bảng qua server');

    const ends = () => within(screen.getByRole('navigation', { name: 'Bài trước và bài sau' })).getAllByRole('link');
    fireEvent.click(ends()[1]);
    expect(heading()).toBe('Theo dõi và xử lý lỗi');
    fireEvent.click(ends()[0]);
    expect(heading()).toBe('Nổi bảng qua server');
  });

  it.each(TOPICS.map((t) => [t.id] as const))('%s: has a picture or a table, and only links to topics that exist', (id) => {
    const { container } = open(`/huong-dan/${id}`);
    const article = container.querySelector('article')!;
    expect(article.querySelector('figure, table')).not.toBeNull();
    const targets = [...article.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    for (const target of targets) expect(TOPICS.map((t) => `/huong-dan/${t.id}`)).toContain(target);
  });

  it('tells how to repost a chapter whose edit is too small to be noticed', () => {
    const { container } = open('/huong-dan/chuong-moi');
    const section = [...container.querySelectorAll('section')].find((s) => s.textContent?.includes('Sửa một chương đã đăng'));
    expect(section?.textContent).toContain('Đăng lại từ chương…');
    expect(section?.textContent).toContain('Upload theo khoảng');
    expect(section?.textContent).toContain('Đẩy chương mới');
    expect(section?.textContent).toContain('Truyện đang tạm dừng hay lỗi thì chờ tới khi bấm Chạy lại.');
    open('/huong-dan/hoi-dap');
    expect(screen.getByText('Sửa chính tả chương cũ mà TTC vẫn là bản cũ?')).toBeTruthy();
    expect(document.body.textContent).toContain('Chỉ cần ghi đè vài chương đã sửa thì dùng Đăng lại từ chương…, không phải gỡ.');
    open('/huong-dan/noi-bang');
    expect(document.body.textContent).toContain('không phải gỡ.');
  });

  it('shows which chapters each upload mode sends', () => {
    open('/huong-dan/dang-chuong');
    const sent = () => within(screen.getByRole('list', { name: 'Khi bấm Upload' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(sent()).toEqual(['1giữ', '2giữ', '3giữ', '4giữ', '5giữ', '6thêm', '7thêm']);
    fireEvent.click(screen.getByRole('button', { name: 'Upload theo khoảng' }));
    expect(sent()).toEqual(['1giữ', '2giữ', '3ghi đè', '4ghi đè', '5ghi đè', '6thêm', '7thêm']);
    fireEvent.click(screen.getByRole('button', { name: 'Upload tất cả (ghi đè)' }));
    expect(sent()).toEqual(['1ghi đè', '2ghi đè', '3ghi đè', '4ghi đè', '5ghi đè', '6thêm', '7thêm']);
  });

  it('works out the schedule of the server from the numbers typed', () => {
    open('/huong-dan/noi-bang');
    const posts = () => within(screen.getByRole('list', { name: 'Lịch đăng' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(posts()).toEqual(['Ngay khi đưa lênchương 1–100', 'Sau 12 giờchương 101', 'Sau 1 ngàychương 102', 'Sau 1,5 ngàychương 103']);
    expect(screen.getByText(/còn 200 lượt, khoảng 100 ngày/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Mỗi lượt'), { target: { value: '4' } });
    expect(screen.getByText(/còn 50 lượt, khoảng 25 ngày/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Số chương của truyện'), { target: { value: '80' } });
    expect(posts()).toEqual(['Ngay khi đưa lênchương 1–80']);
    expect(screen.getByText(/Cả 80 chương lên TTC ngay một lượt/)).toBeTruthy();
  });
});

describe('the names the guide uses', () => {
  const files = import.meta.glob<string>('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
  const own = (path: string) => path.startsWith('/src/features/guide/');
  const app = Object.entries(files)
    .filter(([path]) => !own(path) && !path.includes('.test.'))
    .map(([, text]) => text)
    .join('\n');
  const names = Object.entries(files)
    .filter(([path]) => own(path) && !path.includes('.test.'))
    .flatMap(([, text]) => [...text.matchAll(/<(?:Ui|Badge[^>]*)>([^<{]+)<\//g)].map((m) => m[1]));

  it('finds them', () => {
    expect(new Set(names).size).toBeGreaterThan(30);
  });

  // A button was renamed, or removed: the guide must follow.
  it.each([...new Set(names)].map((name) => [name]))('“%s” is in the app', (name) => {
    expect(app).toContain(name);
  });
});
