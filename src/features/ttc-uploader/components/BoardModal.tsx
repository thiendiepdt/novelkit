import { useEffect, useState } from 'react';
import { ExternalLink, History, ListOrdered, Loader2, Pause, Play, RefreshCw, TrendingUp, X } from 'lucide-react';
import { useSettingsModal } from '@/features/settings/context/SettingsModalContext';
import { openExternal } from '@/shared/utils/openExternal';
import { useBoard, useOpenStoryRefresh } from '../board';
import type { BoardEngine } from '../board/boardEngine';
import { describeBoardError } from '../board/client';
import { boardStatus, clockText, describeStory, historyText, isPosting, storyPage } from '../board/format';
import { STORY_GAP_MAX_MINUTES } from '../board/schedule';
import type { AccountView, HistoryEntry, StoryView } from '../board/types';
import { CountInput } from './CountInput';
import { StoryProgressBar } from './StoryProgressBar';

interface BoardModalProps {
  /** Username of the active TTC account: only its stories can be opened from here. */
  account: string;
  onClose: () => void;
  onOpenBook: (bookId: number) => void;
}

/** What needs the user first, then what is posted soonest. */
const rank = (story: StoryView) =>
  story.accountStatus === 'needs_login' || story.status === 'error' ? 0 : { running: 1, paused: 2, caught_up: 3 }[story.status];
const byUrgency = (a: StoryView, b: StoryView) => rank(a) - rank(b) || (a.nextTurnAt ?? 0) - (b.nextTurnAt ?? 0) || a.id - b.id;

const SMALL = 'px-2.5 py-1 text-xs rounded-lg cursor-pointer flex items-center gap-1 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * "Nổi bảng": every story the update-board server has for this key (all TTC accounts), how far each
 * is, when its next turn comes, and the server's post history.
 */
export function BoardModal({ account, onClose, onOpenBook }: BoardModalProps) {
  const { engine, snapshot } = useBoard();
  const { openSettings } = useSettingsModal();
  const [tab, setTab] = useState<'stories' | 'history'>('stories');
  const [now, setNow] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  /** Why pausing or resuming a story failed, by book. */
  const [failed, setFailed] = useState<Record<number, string | null>>({});

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // As it is now, not as of the last look up to ten minutes ago; then every minute.
  useEffect(() => {
    void engine?.refresh();
  }, [engine]);
  useOpenStoryRefresh(engine, true);

  if (!engine || !snapshot) return null;

  const { configured, keyRefused, error, refreshedAt, activity, busyBooks } = snapshot;
  const usable = configured && !keyRefused;
  const stories = [...snapshot.stories].sort(byUrgency);
  const posting = stories.filter(isPosting);
  const done = stories.reduce((sum, s) => sum + s.originalsOnTtc, 0);
  const total = stories.reduce((sum, s) => sum + s.originalsTotal, 0);
  const turns = posting.filter((s) => s.originalsOnTtc < s.originalsTotal && s.nextTurnAt !== null).map((s) => s.nextTurnAt!);
  const nextTurn = turns.length > 0 ? Math.min(...turns) : null;

  const refresh = async () => {
    setRefreshing(true);
    await engine.refresh();
    setRefreshing(false);
  };

  const act = async (bookId: number, action: () => Promise<void>) => {
    setFailed((all) => ({ ...all, [bookId]: null }));
    try {
      await action();
    } catch (e) {
      setFailed((all) => ({ ...all, [bookId]: describeBoardError(e) }));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70" style={{ animation: 'overlayIn 0.2s ease-out' }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="board-title"
        className="bg-bg-card border border-border-main rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl"
        style={{ animation: 'slideUp 0.3s ease-out' }}
      >
        <div className="px-5 py-4 border-b border-border-main flex items-center gap-2 bg-bg-hover/30 rounded-t-xl">
          <TrendingUp size={18} className="text-gold" />
          <h2 id="board-title" className="text-lg font-bold text-text-primary">
            Nổi bảng qua server
          </h2>
          <button type="button" onClick={onClose} aria-label="Đóng cửa sổ" className="ml-auto text-text-dim hover:text-text-primary cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <div className="px-5 pt-4 pb-3 flex flex-col gap-3 text-sm text-text-secondary">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-xs flex-1 min-w-64">
              Server tự đăng từng truyện theo lịch của nó, kể cả khi tắt máy. Đưa truyện lên và chỉnh lịch trong{' '}
              <strong className="text-text-primary">Quản lý chương</strong> → Cách đăng.
            </p>
            {usable && (
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={refreshing}
                title={refreshedAt === null ? undefined : `Cập nhật lúc ${clockText(refreshedAt)}`}
                className={`${SMALL} bg-bg-hover border border-border-main text-text-primary hover:border-gold/50`}
              >
                <RefreshCw size={12} className={refreshing ? 'motion-safe:animate-spin' : ''} /> Làm mới
              </button>
            )}
          </div>

          {!configured ? (
            <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-gold/30 bg-gold/10 text-xs">
              <span>Chưa có API key của server nổi bảng. Key do chủ server cấp.</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openSettings(undefined, undefined, 'boardServer');
                }}
                className={`${SMALL} font-bold bg-gold text-bg-primary hover:bg-gold/90`}
              >
                Nhập API key
              </button>
            </div>
          ) : (
            error && (
              <div role="alert" className="p-3 rounded-lg border border-crimson/30 bg-crimson/10 text-xs text-crimson break-words">
                {error}
                {stories.length > 0 && ' Danh sách dưới đây là của lần cập nhật trước.'}
              </div>
            )
          )}

          {/* Overall progress */}
          {stories.length > 0 && (
            <div className="bg-bg-hover/40 border border-border-main rounded-lg p-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs">
                <span className="text-text-primary font-medium">
                  {done.toLocaleString('vi-VN')}/{total.toLocaleString('vi-VN')} chương gốc đã lên TTC
                </span>
                <span>
                  {posting.length > 0 ? `${posting.length} truyện đang chạy` : 'Không có truyện nào đang chạy'}
                  {nextTurn !== null && ` · lượt kế: ${nextTurn <= now ? 'sắp đăng' : clockText(nextTurn)}`}
                </span>
              </div>
              <StoryProgressBar posted={done} total={total} />
            </div>
          )}

          {usable &&
            snapshot.accounts
              .filter((a) => stories.some((s) => s.account === a.username))
              .map((a) => (
                <StoryGap
                  key={a.username}
                  engine={engine}
                  account={a}
                  crowded={stories.filter((s) => s.account === a.username && s.crowded).length}
                />
              ))}

          {/* Tabs */}
          <div className="flex items-center gap-2 border-b border-border-main -mb-3">
            {(
              [
                { key: 'stories', label: `Truyện (${stories.length})`, icon: <ListOrdered size={14} /> },
                { key: 'history', label: 'Lịch sử đăng', icon: <History size={14} /> },
              ] as const
            ).map((t) => (
              <button
                key={t.key}
                type="button"
                aria-pressed={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 border-b-2 -mb-px transition-colors cursor-pointer ${
                  tab === t.key ? 'border-gold text-gold' : 'border-transparent text-text-secondary hover:text-text-primary'
                }`}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 pt-1 pb-3">
          {tab === 'stories' && stories.length === 0 && (
            <div className="py-8 text-center text-text-dim text-sm">
              Chưa có truyện nào trên server. Mở Quản lý chương của một truyện và chọn Cách đăng: Nổi bảng qua server.
            </div>
          )}
          {tab === 'stories' && (
            <ul className="divide-y divide-border-main">
              {stories.map((story) => {
                const bookId = story.ttcBookId;
                const own = story.account === account;
                const status = boardStatus(story);
                const busy = busyBooks.includes(bookId);
                const problem = failed[bookId] ?? story.lastError;
                const stopped = story.status === 'paused' || story.status === 'error';
                return (
                  <li key={story.id} aria-busy={busy} className="py-2.5 flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenBook(bookId)}
                          disabled={!own}
                          title={own ? 'Mở trang quản lý chương của truyện' : `Truyện của tài khoản ${story.account}`}
                          className="min-w-0 text-left text-sm font-medium text-text-primary hover:text-gold disabled:hover:text-text-primary transition-colors cursor-pointer disabled:cursor-default truncate"
                        >
                          {story.title}
                        </button>
                        <span className={`flex-shrink-0 px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${status.className}`}>
                          {status.text}
                        </span>
                        {!own && <span className="flex-shrink-0 max-w-32 text-[11px] text-purple truncate">@{story.account}</span>}
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <StoryProgressBar posted={story.originalsOnTtc} total={story.originalsTotal} className="flex-1" />
                        <span className="text-[11px] text-text-secondary whitespace-nowrap tabular-nums">
                          {story.originalsOnTtc}/{story.originalsTotal}
                        </span>
                      </div>
                      <p className="text-xs text-text-dim mt-0.5">{describeStory(story, now)}</p>
                      {busy && (
                        <p className="text-xs text-gold mt-0.5 flex items-center gap-1.5">
                          <Loader2 size={12} className="motion-safe:animate-spin" />{' '}
                          {activity?.bookId === bookId ? activity.text : 'Đang đợi tới lượt'}
                        </p>
                      )}
                      {problem && <p className="text-xs text-crimson mt-0.5 break-words">{problem}</p>}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {usable && story.status !== 'caught_up' && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`${stopped ? 'Chạy lại' : 'Tạm dừng'}: ${story.title}`}
                          onClick={() => void act(bookId, () => (stopped ? engine.resume(bookId) : engine.pause(bookId)))}
                          className={`${SMALL} ${
                            stopped ? 'font-medium bg-gold/15 text-gold hover:bg-gold/25' : 'bg-bg-hover border border-border-main text-text-primary hover:border-gold/50'
                          }`}
                        >
                          {stopped ? <Play size={12} /> : <Pause size={12} />} {stopped ? 'Chạy lại' : 'Tạm dừng'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void openExternal(storyPage(story))}
                        aria-label={`Mở trên web: ${story.title}`}
                        title="Mở trên web"
                        className="p-1 text-text-dim hover:text-gold cursor-pointer"
                      >
                        <ExternalLink size={14} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {tab === 'history' && usable && <PostHistory engine={engine} refreshedAt={refreshedAt} />}
        </div>

        <div className="px-5 py-3 border-t border-border-main flex justify-end bg-bg-hover/50 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}

/** "Các truyện của @abc cách nhau [5] phút": so that they do not come on the update board together. */
function StoryGap({ engine, account, crowded }: { engine: BoardEngine; account: AccountView; crowded: number }) {
  const { username, storyGapMinutes } = account;
  const [edit, setEdit] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minutes = edit ?? storyGapMinutes;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await engine.setStoryGap(username, minutes);
      setEdit(null);
    } catch (e) {
      setError(describeBoardError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span>
        Các truyện của <span className="text-text-primary">@{username}</span> cách nhau
      </span>
      <CountInput
        label={`Các truyện của @${username} cách nhau (phút)`}
        value={minutes}
        min={0}
        max={STORY_GAP_MAX_MINUTES}
        disabled={saving}
        onChange={setEdit}
      />
      <span>phút</span>
      {minutes !== storyGapMinutes && (
        <button type="button" disabled={saving} onClick={() => void save()} className={`${SMALL} font-bold bg-gold text-bg-primary hover:bg-gold/90`}>
          Lưu
        </button>
      )}
      {crowded > 0 && (
        <span className="text-gold">{crowded} truyện không đủ chỗ trong khung giờ, phải chờ khung sau: nới khung giờ hoặc giảm số phút này.</span>
      )}
      {error && (
        <span role="alert" className="text-crimson break-words">
          {error}
        </span>
      )}
    </div>
  );
}

/** The server's latest posts, read again each time the lists were refreshed. */
function PostHistory({ engine, refreshedAt }: { engine: BoardEngine; refreshedAt: number | null }) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let latest = true;
    engine.history().then(
      (list) => {
        if (!latest) return;
        setEntries(list);
        setError(null);
      },
      (e) => {
        if (latest) setError(describeBoardError(e));
      },
    );
    return () => {
      latest = false;
    };
  }, [engine, refreshedAt]);

  return (
    <>
      {error && (
        <p role="alert" className="py-2 text-xs text-crimson break-words">
          {error}
        </p>
      )}
      {!entries && !error && <div className="py-8 text-center text-text-dim text-sm">Đang tải lịch sử đăng...</div>}
      {entries?.length === 0 && <div className="py-8 text-center text-text-dim text-sm">Server chưa đăng lần nào.</div>}
      <ul className="divide-y divide-border-main">
        {entries?.map((entry) => (
          <li key={entry.id} className="py-2 flex items-start gap-3 text-xs">
            <span className="text-text-dim whitespace-nowrap w-24 flex-shrink-0 tabular-nums">{clockText(entry.at)}</span>
            <div className="flex-1 min-w-0">
              <p className="text-text-primary truncate">{entry.storyTitle}</p>
              <p className={entry.ok ? 'text-text-secondary break-words' : 'text-crimson break-words'}>
                {historyText(entry)}
                {!entry.ok && ' · lỗi'}
                {entry.message && `${entry.ok ? ' · ' : ': '}${entry.message}`}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
