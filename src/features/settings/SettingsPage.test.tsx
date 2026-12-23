import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsProvider } from './context/SettingsContext';
import { SettingsPanel } from './SettingsPage';

const ITEM = 'Bỏ chương dưới 500 chữ';

function renderPanel(bookId?: number) {
  render(
    <SettingsProvider>
      <SettingsPanel onClose={() => {}} initialBookId={bookId} initialBookTitle={bookId ? 'Truyện thử' : undefined} initialCategory="ttcUploader" />
    </SettingsProvider>,
  );
}

const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? '{}');

describe('SettingsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('offers Bỏ chương dưới 500 chữ for a book only', () => {
    renderPanel(5);
    const toggle = screen.getByRole('button', { name: ITEM });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(stored('nk_book_settings')[5].ttcUploader).toEqual({ skipShortChapters: true });
    expect(stored('nk_global_settings').ttcUploader.skipShortChapters).toBe(false);

    fireEvent.change(screen.getByDisplayValue('📖 Truyện thử'), { target: { value: 'global' } });
    expect(screen.getByText('Bỏ qua số chương đầu trên web')).toBeTruthy();
    expect(screen.queryByText(ITEM)).toBeNull();
    expect(screen.queryByRole('button', { name: ITEM })).toBeNull();
  });

  it('takes one setting of a book back to the global value, and only that one', () => {
    localStorage.setItem('nk_book_settings', JSON.stringify({
      5: { splitter: { maxWords: 2000 }, ttcUploader: { folderPath: 'D:/truyen/5', skipShortChapters: true } },
      6: { ttcUploader: { skipShortChapters: true } },
    }));
    renderPanel(5);
    // A click on the name of the setting is not a click on its reset button.
    fireEvent.click(screen.getByText(ITEM));
    expect(screen.getByRole('button', { name: ITEM }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Đang Override (Reset)' }));
    expect(screen.getByRole('button', { name: ITEM }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Đang Override (Reset)' })).toBeNull();
    expect(stored('nk_book_settings')).toEqual({
      5: { splitter: { maxWords: 2000 }, ttcUploader: { folderPath: 'D:/truyen/5' } },
      6: { ttcUploader: { skipShortChapters: true } },
    });
  });
});
