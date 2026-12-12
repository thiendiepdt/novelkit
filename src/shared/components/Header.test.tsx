import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Header from './Header';

vi.mock('@/shared/components', () => ({ DownloadQueueManager: () => null, UploadQueueManager: () => null }));
vi.mock('@/features/settings/context/SettingsModalContext', () => ({ useSettingsModal: () => ({ openSettings: vi.fn() }) }));
vi.mock('@/features/ttc-uploader/revenue', () => ({ RevenueTicker: () => <div>ticker</div> }));

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Header />
    </MemoryRouter>,
  );

describe('Header', () => {
  it('shows the revenue ticker on the TTC uploader only', () => {
    const { unmount } = renderAt('/ttc-uploader');
    expect(screen.getByText('ticker')).toBeTruthy();
    unmount();

    for (const path of ['/', '/text-formatter', '/downloads']) {
      const view = renderAt(path);
      expect(screen.queryByText('ticker')).toBeNull();
      view.unmount();
    }
  });

  it('leads to the guide from every page, and says when it is open', () => {
    for (const path of ['/', '/ttc-uploader', '/downloads']) {
      const view = renderAt(path);
      const link = screen.getByRole('link', { name: 'Hướng dẫn sử dụng' });
      expect(link.getAttribute('href')).toBe('/huong-dan');
      expect(link.getAttribute('aria-current')).toBeNull();
      view.unmount();
    }
    renderAt('/huong-dan/noi-bang');
    expect(screen.getByRole('link', { name: 'Hướng dẫn sử dụng' }).getAttribute('aria-current')).toBe('page');
  });
});
