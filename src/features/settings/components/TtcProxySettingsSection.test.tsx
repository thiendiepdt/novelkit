import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { SettingsProvider } from '../context/SettingsContext';
import { useSettings } from '../hooks/useSettings';
import type { TtcProxySettings } from '../types';
import { TtcProxySettingsSection } from './TtcProxySettingsSection';

const BAD = 'Địa chỉ proxy không dùng được: cần dạng http://tên:mật-khẩu@máy:cổng.';

function Harness({ initial, spy }: { initial: TtcProxySettings; spy?: (patch: Partial<TtcProxySettings>) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <TtcProxySettingsSection
      value={value}
      onChange={(patch) => {
        spy?.(patch);
        setValue((v) => ({ ...v, ...patch }));
      }}
    />
  );
}

const address = () => screen.getByPlaceholderText('http://tên:mật-khẩu@máy:cổng') as HTMLInputElement;

describe('TtcProxySettingsSection', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('hides the address like a password and trims what is pasted', () => {
    const spy = vi.fn();
    render(<Harness initial={{ enabled: false, url: '' }} spy={spy} />);
    expect(address().type).toBe('password');
    fireEvent.change(address(), { target: { value: '  http://u:p@h:1 \n' } });
    expect(spy).toHaveBeenLastCalledWith({ url: 'http://u:p@h:1' });
  });

  it('turns the proxy on with its switch', () => {
    const spy = vi.fn();
    render(<Harness initial={{ enabled: false, url: 'http://u:p@h:1' }} spy={spy} />);
    const toggle = screen.getByRole('button', { name: 'Dùng proxy khi tạo truyện mới' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(spy).toHaveBeenLastCalledWith({ enabled: true });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
  });

  it('says when the address cannot be used, and only then', () => {
    render(<Harness initial={{ enabled: true, url: 'h:1' }} />);
    expect(screen.queryByText(BAD)).not.toBeNull();
    fireEvent.change(address(), { target: { value: 'http://u:p@h:1' } });
    expect(screen.queryByText(BAD)).toBeNull();
    fireEvent.change(address(), { target: { value: '' } });
    expect(screen.queryByText(BAD)).toBeNull();
  });

  it('reads settings saved before the proxy existed as off and empty', () => {
    localStorage.setItem('nk_global_settings', JSON.stringify({ boardServer: { apiKey: 'a:b' } }));
    function Probe() {
      return <p data-testid="proxy">{JSON.stringify(useSettings().settings.ttcProxy) ?? 'missing'}</p>;
    }
    render(
      <SettingsProvider>
        <Probe />
      </SettingsProvider>,
    );
    expect(JSON.parse(screen.getByTestId('proxy').textContent ?? '')).toEqual({ enabled: false, url: '' });
  });
});
