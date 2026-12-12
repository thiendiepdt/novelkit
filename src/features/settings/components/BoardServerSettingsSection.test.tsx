import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { BoardServerSettingsSection } from './BoardServerSettingsSection';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@/shared/utils/platform', () => ({ isTauri: () => true }));

function Harness({ initial = 'a:b', spy }: { initial?: string; spy?: (v: string) => void }) {
  const [key, setKey] = useState(initial);
  return (
    <BoardServerSettingsSection
      apiKey={key}
      onChange={(v) => {
        spy?.(v);
        setKey(v);
      }}
    />
  );
}

describe('BoardServerSettingsSection', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('uses a password input and trims what is typed', () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    const input = screen.getByPlaceholderText('tên:key');
    expect(input.getAttribute('type')).toBe('password');
    fireEvent.change(input, { target: { value: '  thiendiepdt:abc \n' } });
    expect(spy).toHaveBeenCalledWith('thiendiepdt:abc');
  });

  it('shows the name of the key owner', async () => {
    invokeMock.mockResolvedValue({ id: 1, name: 'thiendiepdt', email: null, role: 'uploader' });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra key' }));
    expect(await screen.findByText('Key đúng: thiendiepdt')).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith('board_me', { apiKey: 'a:b' });
  });

  it('explains a refused key, and drops the result when the key is edited', async () => {
    invokeMock.mockImplementation(async () => {
      throw { status: 401, code: 'unauthorized', message: 'Unauthorized' };
    });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra key' }));
    expect(
      await screen.findByText(
        'Server không nhận API key này (sai hoặc đã bị thu hồi). Kiểm tra ở Cài đặt → Server nổi bảng.',
      ),
    ).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('tên:key'), { target: { value: 'a:c' } });
    await waitFor(() => expect(screen.queryByText(/Server không nhận API key/)).toBeNull());
  });

  it('ignores an answer that arrives after the key was edited', async () => {
    let resolve: (v: unknown) => void = () => {};
    invokeMock.mockImplementation(() => new Promise((r) => (resolve = r)));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra key' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    fireEvent.change(screen.getByPlaceholderText('tên:key'), { target: { value: 'a:c' } });
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Kiểm tra key' });
    expect(button.disabled).toBe(true);
    await act(async () => resolve({ id: 1, name: 'thiendiepdt', email: null, role: 'uploader' }));
    // The answer was handled…
    expect(button.disabled).toBe(false);
    // …and not shown.
    expect(screen.queryByText(/Key đúng/)).toBeNull();
  });
});
