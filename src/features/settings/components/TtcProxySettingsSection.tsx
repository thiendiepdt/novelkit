import { PROXY_BAD, proxyHost } from '@/features/ttc-uploader/proxy';
import type { TtcProxySettings } from '../types';
import { SettingsItem, SettingsText, SettingsToggle } from './SettingsItem';

const TOGGLE = 'Dùng proxy khi tạo truyện mới';

/** The proxy of "Đăng truyện mới" (global: the same for every story). */
export function TtcProxySettingsSection({
  value,
  onChange,
}: {
  value: TtcProxySettings;
  onChange: (patch: Partial<TtcProxySettings>) => void;
}) {
  const unusable = value.url !== '' && proxyHost(value.url) === null;
  return (
    <div className="flex flex-col gap-2 mt-4">
      <h4 className="text-base font-medium text-text-primary border-b border-border-main pb-2">Proxy khi tạo truyện mới</h4>

      <div className="p-3 bg-bg-hover/50 rounded-xl border border-border-main text-xs text-text-secondary">
        Dùng chung cho mọi truyện. Chỉ bước gửi form tạo truyện đi qua proxy; mở form, kiểm bản quyền, ảnh bìa và đẩy chương vẫn đi thẳng.
      </div>

      <SettingsItem label={TOGGLE}>
        <SettingsToggle label={TOGGLE} checked={value.enabled} onChange={(enabled) => onChange({ enabled })} />
      </SettingsItem>

      <SettingsItem label="Địa chỉ proxy" description="Dạng http://tên:mật-khẩu@máy:cổng hoặc https://…. Chỉ lưu trên máy này.">
        <SettingsText value={value.url} onChange={(url) => onChange({ url: url.trim() })} placeholder="http://tên:mật-khẩu@máy:cổng" secret />
      </SettingsItem>
      {unusable && <p className="px-4 text-xs text-crimson">{PROXY_BAD}</p>}
    </div>
  );
}
