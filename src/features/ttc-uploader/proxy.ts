import type { TtcProxySettings } from '@/features/settings/types';

/** Said of an address that cannot be used; never quotes it (it holds the proxy's password). */
export const PROXY_BAD = 'Địa chỉ proxy không dùng được: cần dạng http://tên:mật-khẩu@máy:cổng.';

/** Said where a story is created while the proxy is on but its address cannot be used. */
export const PROXY_UNUSABLE = 'Proxy đang bật nhưng địa chỉ không dùng được: sửa hoặc tắt ở Cài đặt → TTC Uploader.';

/** What the create-story form does with the proxy of the settings. */
export type CreateStoryProxy = { kind: 'off' } | { kind: 'on'; url: string; host: string } | { kind: 'bad' };

/**
 * The host of an `http://` or `https://` proxy address (what may be shown of it); null if unusable.
 * Nothing may follow the port: a password typed raw with `/`, `?` or `#` would otherwise turn the
 * user name into the host, and show it.
 */
export function proxyHost(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') return null;
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

/** Off while the switch is off; on, the trimmed address must be usable, else nothing may be sent. */
export function createStoryProxy(settings: TtcProxySettings): CreateStoryProxy {
  if (!settings.enabled) return { kind: 'off' };
  const url = settings.url.trim();
  const host = proxyHost(url);
  return host === null ? { kind: 'bad' } : { kind: 'on', url, host };
}
