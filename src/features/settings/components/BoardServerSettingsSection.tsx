import { useEffect, useRef, useState } from 'react';
import { isTauri } from '@/shared/utils/platform';
import { SettingsItem, SettingsText } from './SettingsItem';

type CheckState = { kind: 'ok'; name: string } | { kind: 'error'; text: string } | null;

const UNAUTHORIZED =
  'Server không nhận API key này (sai hoặc đã bị thu hồi). Kiểm tra ở Cài đặt → Server nổi bảng.';

/** Reads the `{ status, message }` Rust rejects with; the key is never part of it. */
function describeFailure(e: unknown): string {
  const r = typeof e === 'object' && e !== null ? (e as { status?: unknown; message?: unknown }) : {};
  if (r.status === 401) return UNAUTHORIZED;
  if (typeof r.message === 'string') return r.message;
  return typeof e === 'string' ? e : 'Lỗi không rõ.';
}

/** The API key of the update-board server (ttc.vn-converter.org). */
export function BoardServerSettingsSection({ apiKey, onChange }: { apiKey: string; onChange: (apiKey: string) => void }) {
  const [check, setCheck] = useState<CheckState>(null);
  const [checking, setChecking] = useState(false);

  const keyRef = useRef(apiKey);
  keyRef.current = apiKey;

  // A result belongs to the key it was asked about.
  useEffect(() => {
    setCheck(null);
  }, [apiKey]);

  const runCheck = async () => {
    const asked = apiKey;
    // An answer that arrives after the key was edited is no longer about this key.
    const current = () => keyRef.current === asked;
    setChecking(true);
    setCheck(null);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const me = await invoke<{ name: string }>('board_me', { apiKey });
      if (current()) setCheck({ kind: 'ok', name: me.name });
    } catch (e) {
      if (current()) setCheck({ kind: 'error', text: describeFailure(e) });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-lg font-medium text-text-primary mb-2 border-b border-border-main pb-2">Server nổi bảng</h3>

      <div className="p-3 bg-bg-hover/50 rounded-xl border border-border-main text-xs text-text-secondary">
        Server tự đăng chương lên TTC theo lịch để truyện nổi bảng. Cần API key do chủ server cấp.
      </div>

      <SettingsItem
        label="API key"
        description="Key do chủ server cấp, dạng tên:key. Chỉ gửi tới https://ttc.vn-converter.org và chỉ lưu trên máy này."
      >
        <SettingsText value={apiKey} onChange={(v) => onChange(v.trim())} placeholder="tên:key" secret />
      </SettingsItem>

      {isTauri() && (
        <div className="px-4 flex flex-col items-start gap-2">
          <button
            type="button"
            onClick={runCheck}
            disabled={checking || apiKey === ''}
            className="px-3 py-1.5 rounded-lg text-sm border border-border-main text-text-primary hover:bg-bg-hover disabled:opacity-50"
          >
            Kiểm tra key
          </button>
          {check?.kind === 'ok' && <p className="text-xs text-jade">Key đúng: {check.name}</p>}
          {check?.kind === 'error' && <p className="text-xs text-crimson">{check.text}</p>}
        </div>
      )}
    </div>
  );
}
