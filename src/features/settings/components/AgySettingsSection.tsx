import { useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { Select } from '@/shared/components';
import { isTauri } from '@/shared/utils/platform';
import type { AgySettings } from '../types';
import { SettingsItem, SettingsText } from './SettingsItem';

interface AgyModel {
  id: string;
  label: string;
}

/** `agy_status` (src-tauri/src/agy.rs). */
interface AgyStatus {
  found: boolean;
  path: string | null;
  version: string | null;
  models: AgyModel[];
  /** The model agy answers with when none is chosen here, as its own settings name it. */
  defaultModel: string | null;
  /** Why agy was not found, or why its model list could not be read. */
  message: string | null;
}

const INSTALL_COMMAND = 'irm https://antigravity.google/cli/install.ps1 | iex';

/** Rust's messages point to Cài đặt → AI for the other places they show up; this is that page. */
const hereless = (message: string) => message.replace(/\s*\(Cài đặt → AI\)$/, '');

/** Settings → AI with the agy engine: where agy is, and which model answers. */
export function AgySettingsSection({ value, onChange }: { value: AgySettings; onChange: (patch: Partial<AgySettings>) => void }) {
  const [status, setStatus] = useState<AgyStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [round, setRound] = useState(0);
  const path = value.path.trim();

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    // Asked once the path settles: `agy models` asks Google for the list.
    const timer = setTimeout(() => {
      setChecking(true);
      import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke<AgyStatus>('agy_status', { path: path || null }))
        .then((s) => {
          if (!cancelled) setStatus(s);
        })
        .catch((e: unknown) => {
          if (!cancelled) {
            setStatus({ found: false, path: null, version: null, models: [], defaultModel: null, message: String(e) });
          }
        })
        .finally(() => {
          if (!cancelled) setChecking(false);
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [path, round]);

  const models = status?.models ?? [];
  const chosenIsListed = models.some((m) => m.id === value.model);

  return (
    <>
      <div className="px-4 py-2 flex flex-col gap-2 text-xs">
        {!isTauri() ? (
          <p className="text-text-dim">agy chỉ dùng được trong bản desktop.</p>
        ) : !status ? (
          <p className="flex items-center gap-1.5 text-text-dim">
            <Loader2 size={12} className="animate-spin" /> Đang tìm agy...
          </p>
        ) : status.found ? (
          <p className="text-jade break-all">
            Đang dùng {status.path}
            {status.version ? ` (${status.version})` : ''}
          </p>
        ) : (
          <div className="flex flex-col gap-2 p-3 rounded-xl border border-crimson/30 bg-crimson/5 text-text-secondary">
            <p className="text-crimson">{status.message && hereless(status.message)}</p>
            <ol className="list-decimal pl-4 flex flex-col gap-1.5">
              <li>
                Mở PowerShell, chạy:
                <code className="block mt-1 px-2 py-1.5 rounded-md bg-bg-card border border-border-main font-mono text-text-primary select-all">
                  {INSTALL_COMMAND}
                </code>
              </li>
              <li>
                Mở terminal mới, gõ <code className="font-mono text-text-primary">agy</code> rồi đăng nhập Google theo hướng dẫn.
              </li>
              <li>Bấm Kiểm tra lại.</li>
            </ol>
          </div>
        )}
        {status?.found && status.message && <p className="text-crimson">{status.message}</p>}
        {isTauri() && (
          <button
            type="button"
            onClick={() => setRound((r) => r + 1)}
            disabled={checking}
            className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-main text-text-secondary hover:text-gold hover:border-border-gold transition-colors disabled:opacity-50 disabled:cursor-wait"
          >
            {checking ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            Kiểm tra lại
          </button>
        )}
      </div>

      <SettingsItem label="Model" description="Model agy dùng để trả lời. Để mặc định thì dùng model đang chọn trong agy.">
        <Select value={value.model} onChange={(e) => onChange({ model: e.target.value })} className="text-sm">
          <option value="">{status?.defaultModel ? `Mặc định: ${status.defaultModel}` : 'Mặc định của agy'}</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          {value.model && !chosenIsListed && <option value={value.model}>{value.model}</option>}
        </Select>
      </SettingsItem>

      <SettingsItem label="Đường dẫn agy" description="Để trống để tự tìm trong PATH, rồi trong %LOCALAPPDATA%\agy\bin.">
        <SettingsText value={value.path} onChange={(v) => onChange({ path: v })} placeholder="Tự tìm" />
      </SettingsItem>
    </>
  );
}
