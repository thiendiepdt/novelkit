import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CloudUpload, ExternalLink, Loader2, Pause, Play, Trash2 } from 'lucide-react';
import { useSettingsModal } from '@/features/settings/context/SettingsModalContext';
import { useSettings } from '@/features/settings/hooks/useSettings';
import { Tooltip } from '@/shared/components';
import { openExternal } from '@/shared/utils/openExternal';
import { useBoard } from '../board';
import { SPLIT_FIELDS, diffSettings, sharedFromApp } from '../board/boardState';
import { describeBoardError } from '../board/client';
import type { FolderCheck } from '../board/folderCheck';
import { boardStatus, describeChanges, nextTurnText, riskTexts, storyPage } from '../board/format';
import type { StorySettings } from '../board/types';
import { useDrip } from '../drip';
import type { TtcStory } from '../types';
import { DripProgressBar } from './DripProgressBar';

/** First batch and chapters per turn, in original chapters: settings that only the server has. */
type Pace = Pick<StorySettings, 'initialBatch' | 'perTurn'>;
const DEFAULT_PACE: Pace = { initialBatch: 100, perTurn: 1 };

/** Said while the engine is busy with a command given before: it shows nothing for one that waits. */
const QUEUED = 'Đang đợi thao tác trước đó xong';

/** Asked before an action that destroys something. */
type Question = { kind: 'publish'; check: Extract<FolderCheck, { kind: 'ready' }> } | { kind: 'save' } | { kind: 'remove' };

const BUTTON =
  'px-3 py-1.5 text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 whitespace-nowrap';
const GOLD = `${BUTTON} font-bold bg-gold text-bg-primary hover:bg-gold/90`;
const PLAIN = `${BUTTON} font-medium bg-bg-hover border border-border-main text-text-primary hover:border-gold/50`;
const DANGER = `${BUTTON} font-medium bg-crimson/10 text-crimson hover:bg-crimson/20`;

/**
 * A whole number between `min` and `max`. `onChange` gets only such numbers, as they are typed;
 * anything else stays in the box until it is left, and then becomes the nearest one.
 */
function CountInput({
  label,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  /** What is typed, while it cannot be used. */
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={min}
      max={max}
      aria-label={label}
      disabled={disabled}
      value={draft ?? String(value)}
      onChange={(e) => {
        const typed = e.target.value;
        const count = Number(typed);
        const usable = typed !== '' && Number.isInteger(count) && count >= min && count <= max;
        setDraft(usable ? null : typed);
        if (usable) onChange(count);
      }}
      onBlur={() => {
        if (draft) onChange(Math.min(max, Math.max(min, Math.round(Number(draft)))));
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      className="w-16 px-1.5 py-1 bg-bg-hover border border-border-main rounded text-xs text-text-primary text-center disabled:opacity-50"
    />
  );
}

/** Says what an action would destroy; nothing is done before `onConfirm`. */
function Ask({
  children,
  confirm,
  blocked,
  disabled,
  onConfirm,
  onCancel,
}: {
  children: ReactNode;
  confirm: string;
  /** Why it cannot be confirmed any more. */
  blocked?: string | null;
  disabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2.5 py-1.5 rounded-lg border border-crimson/30 bg-crimson/10">
      <div className="flex-1 basis-72 min-w-0 text-[11px] text-crimson break-words">{children}</div>
      <div className="ml-auto flex items-center gap-2">
        <button type="button" onClick={onCancel} className={PLAIN}>
          Thôi
        </button>
        <Tooltip content={blocked} side="top">
          <button
            type="button"
            disabled={disabled || !!blocked}
            onClick={onConfirm}
            className={`${BUTTON} font-bold bg-crimson text-white hover:bg-crimson/90`}
          >
            {confirm}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

interface BoardBookControlsProps {
  book: TtcStory;
  /** Username of the account the story belongs to; '' while it is not known. */
  account: string;
  /** An upload of this story from this machine is queued or running. */
  uploadBusy: boolean;
}

/**
 * "Nổi bảng qua server" for the open story: put it on the update-board server, or follow it there,
 * push its folder, save its settings, pause and remove it. The server's settings are the real ones:
 * edits of the toolbar are listed here and only sent when the user saves them.
 */
export function BoardBookControls({ book, account, uploadBusy }: BoardBookControlsProps) {
  const { engine, snapshot } = useBoard();
  const { snapshot: drip } = useDrip();
  const { settings } = useSettings(book.id);
  const { openSettings } = useSettingsModal();

  const story = snapshot?.stories.find((s) => s.ttcBookId === book.id);
  /** The pace as edited here. */
  const [paceEdits, setPaceEdits] = useState<Partial<Pace>>({});
  const [question, setQuestion] = useState<Question | null>(null);
  /** Outcome of the last action, until the next one. */
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  /** An action given here is not over; what to say while the engine has no step to show for it. */
  const [waiting, setWaiting] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  // Put on the server or gone from it, by whoever: what was typed or asked was about the state before.
  const [storyId, setStoryId] = useState(story?.id);
  if (story?.id !== storyId) {
    setStoryId(story?.id);
    setPaceEdits({});
    setQuestion(null);
  }

  const pace: Pace = { ...DEFAULT_PACE, ...(story && { initialBatch: story.settings.initialBatch, perTurn: story.settings.perTurn }), ...paceEdits };
  const changes = story ? diffSettings(story.settings, { ...sharedFromApp(settings), ...pace }) : {};
  const unsaved = Object.keys(changes).length > 0;
  /** Saving would cut chapters that are on TTC in another way. */
  const recuts = !!story && story.originalsOnTtc > 0 && SPLIT_FIELDS.some((field) => field in changes);
  if (question?.kind === 'save' && !recuts) setQuestion(null);

  if (!engine || !snapshot) return null;

  const lock = engine.lockReason(book.id);
  const { configured, keyRefused } = snapshot;
  /** The server takes commands from this machine. */
  const usable = configured && !keyRefused;
  const step = snapshot.activity?.bookId === book.id ? snapshot.activity.text : waiting;
  const busy = step !== null;
  const status = story && boardStatus(story);

  const publishBlock = story
    ? unsaved
      ? 'Lưu hoặc hoàn tác cài đặt trước'
      : null
    : uploadBusy
      ? 'Truyện đang có tiến trình upload, chờ nó xong hoặc hủy nó trước'
      : drip?.plans.some((p) => p.bookId === book.id)
        ? 'Truyện đang nổi bảng từ máy này: bấm "Dừng hẳn" ở cách đăng đó trước'
        : !account
          ? 'Chưa rõ tên tài khoản TTC của truyện: đăng nhập lại TTC trước'
          : null;

  /** One action of the user, up to its end. Nothing else can be pressed meanwhile. */
  const run = async (action: () => Promise<unknown>, text = QUEUED) => {
    setQuestion(null);
    setMessage(null);
    setWaiting(text);
    try {
      await action();
    } catch (e) {
      setMessage({ text: describeBoardError(e), error: true });
    } finally {
      setWaiting(null);
    }
  };

  /** @param digest - of the check that the user agreed to */
  const send = async (digest: string) => {
    setWaiting(QUEUED);
    // Asked now: the check may have found it there.
    if (engine.storyOf(book.id)) await engine.push(book.id, digest);
    // Until it is launched the story is not locked: a user who left may be uploading it by now.
    else if (here.current) await engine.launch({ bookId: book.id, title: book.title, account, ...pace, digest });
  };

  const publish = () =>
    run(async () => {
      const check = await engine.check(book.id, account);
      if (check.kind === 'invalid') setMessage({ text: check.reason, error: true });
      else if (check.kind === 'same') setMessage({ text: 'Folder không có gì mới so với lần đẩy trước', error: false });
      else if (riskTexts(check).length > 0) setQuestion({ kind: 'publish', check });
      else await send(check.digest);
    }, 'Đang kiểm tra folder');

  const save = () =>
    run(async () => {
      await engine.saveSettings(book.id, pace);
      setPaceEdits({});
    });

  const undo = () => {
    engine.undoSettings(book.id);
    setPaceEdits({});
    setMessage(null);
  };

  const paceInput = (field: keyof Pace, text: string, min: number, max: number, tooltip: string) => (
    <div className="flex items-center gap-1.5">
      <span className="text-[11px] text-text-dim whitespace-nowrap">{text}</span>
      <Tooltip content={tooltip} side="top">
        <CountInput
          label={`${text} (chương gốc)`}
          value={pace[field]}
          min={min}
          max={max}
          disabled={busy || !usable}
          onChange={(value) => setPaceEdits((edits) => ({ ...edits, [field]: value }))}
        />
      </Tooltip>
      {!story && (
        <span className="text-[10px] text-text-dim whitespace-nowrap">{field === 'perTurn' ? 'chương gốc / 12 giờ' : 'chương gốc'}</span>
      )}
    </div>
  );
  const paceInputs = (
    <>
      {paceInput('initialBatch', 'Đợt đầu', 0, 100_000, 'Số chương gốc (chưa chia) đăng ngay một lượt lúc đầu')}
      {paceInput('perTurn', 'Mỗi lượt', 1, 20, 'Số chương gốc (chưa chia) đăng mỗi lượt, 12 giờ một lượt')}
    </>
  );

  return (
    <div className="flex flex-col gap-1.5 w-full">
      {!story && lock !== null && <p className="text-[11px] text-text-secondary">{lock}</p>}

      {!story && lock === null && usable && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {paceInputs}
          <div className="ml-auto">
            <Tooltip content={publishBlock ?? 'Gửi các chương trong folder và cài đặt của truyện lên server, server đăng dần lên TTC'} side="top">
              <button type="button" disabled={busy || publishBlock !== null} onClick={() => void publish()} className={GOLD}>
                <CloudUpload size={14} /> Đưa lên server
              </button>
            </Tooltip>
          </div>
        </div>
      )}

      {story && status && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${status.className}`}>{status.text}</span>
            <span className="text-[11px] text-text-dim whitespace-nowrap">
              Lượt kế <span className="text-text-primary tabular-nums">{nextTurnText(story, now)}</span>
            </span>
            {paceInputs}
            {usable && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Tooltip content={publishBlock ?? 'Đọc lại folder rồi đẩy chương mới và chương đã sửa lên server'} side="top">
                  <button type="button" disabled={busy || publishBlock !== null} onClick={() => void publish()} className={GOLD}>
                    <CloudUpload size={14} /> Đẩy chương mới
                  </button>
                </Tooltip>
                {story.status === 'paused' || story.status === 'error' ? (
                  <button type="button" disabled={busy} onClick={() => void run(() => engine.resume(book.id))} className={PLAIN}>
                    <Play size={13} /> Chạy lại
                  </button>
                ) : (
                  <button type="button" disabled={busy} onClick={() => void run(() => engine.pause(book.id))} className={PLAIN}>
                    <Pause size={13} /> Tạm dừng
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => setQuestion({ kind: 'remove' })} className={DANGER}>
                  <Trash2 size={13} /> Gỡ khỏi server
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <DripProgressBar posted={story.originalsOnTtc} total={story.originalsTotal} className="flex-1 max-w-md" />
            <span className="text-[11px] text-text-secondary whitespace-nowrap">
              {story.originalsOnTtc}/{story.originalsTotal} chương gốc đã lên TTC
            </span>
            <button
              type="button"
              onClick={() => void openExternal(storyPage(story))}
              className="ml-auto text-[11px] text-gold hover:underline cursor-pointer flex items-center gap-1 whitespace-nowrap"
            >
              Mở trên web <ExternalLink size={11} />
            </button>
          </div>

          {unsaved && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2.5 py-1.5 rounded-lg border border-gold/30 bg-gold/10">
              <p className="flex-1 basis-72 min-w-0 text-[11px] text-gold break-words">Chưa lưu: {describeChanges(story.settings, changes)}</p>
              <div className="ml-auto flex items-center gap-2">
                <button type="button" disabled={busy} onClick={undo} className={PLAIN}>
                  Hoàn tác
                </button>
                <button
                  type="button"
                  disabled={busy || !usable}
                  onClick={() => (recuts ? setQuestion({ kind: 'save' }) : void save())}
                  className={GOLD}
                >
                  Lưu lên server
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {question?.kind === 'publish' && (
        <Ask
          confirm="Vẫn tiếp tục"
          blocked={publishBlock}
          disabled={busy || !usable}
          onConfirm={() => void run(() => send(question.check.digest))}
          onCancel={() => setQuestion(null)}
        >
          {riskTexts(question.check).map((text) => (
            <p key={text} className="font-semibold">
              {text}
            </p>
          ))}
          {question.check.overwrite && (
            <p className="text-text-secondary">
              Folder: “{question.check.overwrite.local}” · TTC: “{question.check.overwrite.remote}”
            </p>
          )}
        </Ask>
      )}
      {question?.kind === 'save' && (
        <Ask confirm="Vẫn lưu" disabled={busy || !usable} onConfirm={() => void save()} onCancel={() => setQuestion(null)}>
          Đổi cách chia sẽ chia lại toàn bộ và ghi đè trên TTC các chương đã đăng có thay đổi.
        </Ask>
      )}
      {question?.kind === 'remove' && (
        <Ask
          confirm="Vẫn gỡ"
          disabled={busy || !usable}
          onConfirm={() => void run(() => engine.remove(book.id))}
          onCancel={() => setQuestion(null)}
        >
          Server sẽ xóa các chương đã nhận và thôi đăng truyện này. Các chương đã đăng trên TTC không bị đụng tới.
        </Ask>
      )}

      {step !== null && (
        <p className="text-[11px] text-gold flex items-center gap-1.5">
          <Loader2 size={12} className="motion-safe:animate-spin" /> {step}
        </p>
      )}
      {message && <p className={`text-[11px] break-words ${message.error ? 'text-crimson' : 'text-text-secondary'}`}>{message.text}</p>}
      {story?.lastError && <p className="text-[11px] text-crimson break-words">{story.lastError}</p>}

      {(!configured || snapshot.error) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-text-secondary">
          <p>{configured ? 'Không hỏi được server, đang hiện trạng thái lần trước' : 'Chưa có API key của server'}</p>
          {configured && <p className="text-crimson break-words">{snapshot.error}</p>}
          {!usable && (
            <button type="button" onClick={() => openSettings(undefined, undefined, 'boardServer')} className={PLAIN}>
              Mở Cài đặt
            </button>
          )}
        </div>
      )}
      {!usable && lock !== null && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <button type="button" disabled={busy} onClick={() => engine.forget(book.id)} className={DANGER}>
            Bỏ liên kết trên máy này
          </button>
          <p className="flex-1 basis-72 min-w-0 text-[11px] text-crimson">
            Server có thể vẫn đang đăng truyện này. Bỏ liên kết rồi đăng từ máy này thì hai bên có thể đăng chồng lên nhau.
          </p>
        </div>
      )}

      {story && <p className="text-[11px] text-text-dim">Đổi "Sắp xếp" hay "Dòng đầu = tên chương" thì phải đẩy lại folder.</p>}
    </div>
  );
}
