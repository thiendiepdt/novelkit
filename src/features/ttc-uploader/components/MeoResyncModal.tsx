import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Cat, CheckCircle2, ExternalLink, Loader2, Search, X, XCircle } from 'lucide-react';
import { useSettingsModal } from '@/features/settings/context/SettingsModalContext';
import { openExternal } from '@/shared/utils/openExternal';
import type { TtcStory } from '../types';
import { useMeoResync, type ResyncState } from '../meotruyen/useMeoResync';
import { MEOTRUYEN_ORIGIN, type MeoLink } from '../meotruyen/types';

interface MeoResyncModalProps {
  /** The active account's whole list; the stories with a link are listed. */
  books: readonly TtcStory[];
  links: Readonly<Record<number, MeoLink>>;
  onSaveLink: (ttcId: number, link: MeoLink) => void;
  onClose: () => void;
}

const adminUrl = (bookId: number) => `${MEOTRUYEN_ORIGIN}/admin/truyen/${bookId}`;
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').toLowerCase();
const dateOf = (at: number) => new Date(at).toLocaleDateString('vi-VN');

function RowStatus({ state }: { state: ResyncState }) {
  switch (state.kind) {
    case 'waiting':
      return <span className="text-text-dim">Đang chờ</span>;
    case 'reading':
      return (
        <span className="inline-flex items-center gap-1.5 text-gold">
          <Loader2 size={12} className="motion-safe:animate-spin" /> Đang đọc folder và ảnh bìa...
        </span>
      );
    case 'sending': {
      const { step, sent, total } = state.progress;
      return (
        <div className="flex flex-col gap-1">
          <span className="inline-flex items-center gap-1.5 text-gold">
            <Loader2 size={12} className="motion-safe:animate-spin" />
            {step === 'open' ? 'Đang mở phiên nạp...' : step === 'send' ? `Đã gửi ${sent}/${total} chương` : 'Đang chốt...'}
          </span>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={sent}
            className="h-1.5 max-w-md rounded-full bg-white/10 overflow-hidden"
          >
            <div className="h-full bg-gold transition-[width]" style={{ width: `${total ? (sent / total) * 100 : 0}%` }} />
          </div>
        </div>
      );
    }
    case 'done':
      return (
        <span className="inline-flex items-center gap-1.5 text-jade">
          <CheckCircle2 size={12} /> Xong: {state.chapters} chương{state.created ? ' · truyện cũ không còn trên Mèo Truyện, đã tạo bản nháp mới' : ''}
        </span>
      );
    case 'skipped':
      return (
        <span className="inline-flex items-start gap-1.5 text-gold">
          <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" /> Bỏ qua: {state.reason}
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-start gap-1.5 text-crimson">
          <XCircle size={12} className="mt-0.5 flex-shrink-0" /> Lỗi: {state.message}
        </span>
      );
    case 'stopped':
      return <span className="text-text-dim">Đã dừng, truyện trên Mèo Truyện giữ nguyên.</span>;
  }
}

/**
 * "Sync lại Mèo Truyện": tick stories imported to Mèo Truyện before and send them again in one
 * go (after re-translating them), each as its card's "Mèo Truyện ✓" would.
 */
export function MeoResyncModal({ books, links, onSaveLink, onClose }: MeoResyncModalProps) {
  const meo = useMeoResync(books, links, onSaveLink);
  const { openSettings } = useSettingsModal();
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !meo.running) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, meo.running]);

  const shown = useMemo(() => {
    const q = fold(query.trim());
    return q ? meo.rows.filter((r) => fold(r.story.title).includes(q)) : meo.rows;
  }, [meo.rows, query]);
  const shownIds = shown.map((r) => r.story.id);
  const picked = meo.rows.filter((r) => meo.selected.has(r.story.id)).length;

  // Keep the story being sent in view.
  const activeId = meo.rows.find((r) => {
    const kind = meo.states[r.story.id]?.kind;
    return kind === 'reading' || kind === 'sending';
  })?.story.id;
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (activeId === undefined) return;
    listRef.current?.querySelector(`[data-story="${activeId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId]);

  const outcomes = Object.values(meo.states);
  const count = (kind: ResyncState['kind']) => outcomes.filter((s) => s.kind === kind).length;
  const finished = !meo.running && outcomes.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70" style={{ animation: 'overlayIn 0.2s ease-out' }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="meo-resync-title"
        className="bg-bg-card border border-border-main rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl"
        style={{ animation: 'slideUp 0.3s ease-out' }}
      >
        <div className="px-5 py-4 border-b border-border-main flex items-center gap-3 bg-bg-hover/30 rounded-t-xl">
          <Cat size={20} className="text-purple flex-shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 id="meo-resync-title" className="text-lg font-bold text-text-primary">
              Sync lại Mèo Truyện
            </h2>
            <p className="text-xs text-text-dim">
              {meo.rows.length} truyện đã sync lên Mèo Truyện. Mỗi truyện được gửi lại toàn bộ chương trong folder, giữ thể loại và lời BTV
              đã lưu.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={meo.running}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-hover transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-5 pt-4 flex flex-col gap-3">
          {meo.tokenSource === 'none' && (
            <div role="alert" className="p-3 bg-crimson/10 border border-crimson/30 rounded-lg text-sm text-crimson flex flex-wrap items-center gap-2">
              <AlertTriangle size={16} className="flex-shrink-0" />
              <span className="flex-1 min-w-60">Chưa có token Mèo Truyện: nhập vào Cài đặt (hoặc đặt biến môi trường MEOTRUYEN_TOKEN).</span>
              <button
                type="button"
                onClick={() => openSettings(undefined, undefined, 'meoTruyen')}
                className="text-xs font-bold bg-crimson text-white px-3 py-1.5 rounded-lg hover:bg-crimson/90 cursor-pointer whitespace-nowrap"
              >
                Mở cài đặt
              </button>
            </div>
          )}
          {meo.runError && (
            <div role="alert" className="p-3 bg-crimson/10 border border-crimson/30 rounded-lg text-sm text-crimson">
              {meo.runError}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-48">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-dim" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm truyện"
                aria-label="Tìm truyện"
                className="w-full pl-8 pr-3 py-1.5 text-sm bg-bg-primary border border-border-main rounded-lg text-text-primary placeholder:text-text-dim focus:outline-none focus:border-gold/50"
              />
            </div>
            <button
              type="button"
              disabled={meo.running || shown.length === 0}
              onClick={() => meo.setMany(shownIds, true)}
              className="text-xs px-3 py-1.5 rounded-lg border border-border-main text-text-secondary hover:text-gold hover:border-border-gold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default"
            >
              Chọn tất cả
            </button>
            <button
              type="button"
              disabled={meo.running || shown.length === 0}
              onClick={() => meo.setMany(shownIds, false)}
              className="text-xs px-3 py-1.5 rounded-lg border border-border-main text-text-secondary hover:text-gold hover:border-border-gold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default"
            >
              Bỏ chọn
            </button>
          </div>
        </div>

        <ul ref={listRef} className="flex-1 min-h-40 overflow-y-auto px-5 py-3 flex flex-col gap-1.5">
          {meo.rows.length === 0 && <li className="text-sm text-text-dim py-6 text-center">Tài khoản này chưa có truyện nào đã sync lên Mèo Truyện.</li>}
          {meo.rows.length > 0 && shown.length === 0 && <li className="text-sm text-text-dim py-6 text-center">Không có truyện nào khớp.</li>}
          {shown.map(({ story, link }) => {
            const state = meo.states[story.id];
            const checked = meo.selected.has(story.id);
            return (
              <li
                key={story.id}
                data-story={story.id}
                className={`rounded-lg border px-3 py-2 transition-colors ${checked ? 'border-purple/40 bg-purple/5' : 'border-border-main bg-bg-primary/40'}`}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={meo.running}
                    onChange={() => meo.toggle(story.id)}
                    aria-label={`Chọn ${story.title}`}
                    className="accent-purple w-4 h-4 cursor-pointer disabled:cursor-default flex-shrink-0"
                  />
                  <button
                    type="button"
                    disabled={meo.running}
                    onClick={() => meo.toggle(story.id)}
                    className="flex-1 min-w-0 text-left text-sm text-text-primary truncate cursor-pointer disabled:cursor-default"
                  >
                    {story.title}
                  </button>
                  <span className="text-xs text-text-dim whitespace-nowrap">
                    {link.chapters} chương · sync {dateOf(link.at)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void openExternal(adminUrl(link.bookId))}
                    title="Trang sửa truyện trên Mèo Truyện"
                    aria-label={`Mở ${story.title} trên Mèo Truyện`}
                    className="p-1 rounded text-text-dim hover:text-gold cursor-pointer flex-shrink-0"
                  >
                    <ExternalLink size={13} />
                  </button>
                </div>
                {state && (
                  <div className="mt-1.5 pl-7 text-xs">
                    <RowStatus state={state} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <div className="px-5 py-3 border-t border-border-main flex flex-wrap items-center gap-3">
          <span className="flex-1 min-w-48 text-xs text-text-secondary">
            {finished
              ? `Xong ${count('done')} · bỏ qua ${count('skipped')} · lỗi ${count('error')}${count('stopped') ? ' · đã dừng' : ''}`
              : meo.running
                ? `Đang sync ${outcomes.filter((s) => s.kind !== 'waiting').length}/${outcomes.length} truyện`
                : `Đã chọn ${picked} truyện`}
          </span>
          {meo.running ? (
            <button
              type="button"
              onClick={meo.stop}
              className="text-sm font-bold px-4 py-2 rounded-lg border border-crimson/50 text-crimson hover:bg-crimson/10 cursor-pointer"
            >
              Dừng
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void meo.run()}
              disabled={picked === 0 || meo.tokenSource === 'none'}
              className="text-sm font-bold px-4 py-2 rounded-lg bg-purple text-white hover:bg-purple/90 cursor-pointer disabled:opacity-40 disabled:cursor-default"
            >
              Sync lại {picked} truyện
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
