import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CloudUpload, ExternalLink, Loader2, Pause, Play, RefreshCw, Trash2 } from 'lucide-react';
import { useSettingsModal } from '@/features/settings/context/SettingsModalContext';
import { useSettings } from '@/features/settings/hooks/useSettings';
import { Tooltip } from '@/shared/components';
import { notifyUser } from '@/shared/utils/notify';
import { openExternal } from '@/shared/utils/openExternal';
import { useBoard } from '../board';
import { SPLIT_FIELDS, diffSettings, sharedFromApp } from '../board/boardState';
import { describeBoardError } from '../board/client';
import type { FolderCheck } from '../board/folderCheck';
import { boardStatus, describeChanges, nextTurnText, pushedText, riskTexts, storyPage } from '../board/format';
import type { StorySettings } from '../board/types';
import { useDrip } from '../drip';
import type { TtcStory } from '../types';
import { DripProgressBar } from './DripProgressBar';

/** First batch and chapters per turn, in original chapters: settings that only the server has. */
type Pace = Pick<StorySettings, 'initialBatch' | 'perTurn'>;
const DEFAULT_PACE: Pace = { initialBatch: 100, perTurn: 1 };

/** Said of a command that waits for those of other stories: the engine has no step to show for it. */
const QUEUED = 'Thao tác trước đó đang đợi tới lượt';

/** Said of a push whose story left the server. */
const GONE = 'Truyện không còn trên server nên chưa đẩy gì. Muốn đăng tiếp thì đưa truyện lên server lại.';

/** What sends the folder: the button that was pressed, whatever becomes of the story meanwhile. */
type Publish = 'launch' | 'push';

/** Asked before an action that destroys something. */
type Question =
  | { kind: 'publish'; action: Publish; check: Extract<FolderCheck, { kind: 'ready' }> }
  | { kind: 'save' }
  | { kind: 'remove' };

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
  describedBy,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  /** Id of the text that says why it is disabled. */
  describedBy?: string;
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
      aria-describedby={describedBy}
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
  describedBy,
  onConfirm,
  onCancel,
}: {
  children: ReactNode;
  confirm: string;
  /** Why it cannot be confirmed any more. */
  blocked?: string | null;
  disabled: boolean;
  /** Id of the text that says why it is disabled. */
  describedBy?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2.5 py-1.5 rounded-lg border border-crimson/30 bg-crimson/10">
      <div role="alert" className="flex-1 basis-72 min-w-0 text-[11px] text-crimson break-words">
        {children}
      </div>
      <div className="ml-auto flex items-center gap-2">
        <button type="button" onClick={onCancel} className={PLAIN}>
          Thôi
        </button>
        <Tooltip content={blocked} side="top">
          <button
            type="button"
            disabled={disabled || !!blocked}
            aria-describedby={describedBy}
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
  const id = useId();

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
  /**
   * Saving would cut the chapters in another way, and overwrite those on TTC. Whether there are any
   * is not looked at: `originalsOnTtc` is from the last refresh, and the server goes on posting.
   */
  const recuts = SPLIT_FIELDS.some((field) => field in changes);
  if (question?.kind === 'save' && !recuts) setQuestion(null);

  if (!engine || !snapshot) return null;

  const lock = engine.lockReason(book.id);
  const { configured, keyRefused } = snapshot;
  /** The server takes commands from this machine. */
  const usable = configured && !keyRefused;
  /** A command for the story did not end yet, also one given before the story was opened again. */
  const queued = snapshot.busyBooks.includes(book.id);
  const step = snapshot.activity?.bookId === book.id ? snapshot.activity.text : (waiting ?? (queued ? QUEUED : null));
  const busy = step !== null;
  const status = story && boardStatus(story);

  const publishBlock = story
    ? unsaved
      ? 'Lưu hoặc hoàn tác cài đặt trước rồi mới đẩy chương mới được'
      : null
    : uploadBusy
      ? 'Truyện đang có tiến trình upload, chờ nó xong hoặc hủy nó trước'
      : drip?.plans.some((p) => p.bookId === book.id)
        ? 'Truyện đang nổi bảng từ máy này: bấm "Dừng hẳn" ở cách đăng đó trước'
        : !account
          ? 'Chưa rõ tên tài khoản TTC của truyện: đăng nhập lại TTC trước'
          : null;

  // Ids of the texts that say why a button is disabled: its tooltip cannot be reached without a mouse.
  const stepId = `${id}-step`;
  const serverId = `${id}-server`;
  const blockId = `${id}-block`;
  const why = busy ? stepId : usable ? undefined : serverId;
  const whyNotPublish = why ?? (publishBlock === null ? undefined : blockId);

  /** Outside of the controls, for a user who left them. */
  const notify = (text: string, state = '') => void notifyUser(`Nổi bảng qua server${state}`, `“${book.title}”: ${text}`);

  /** Tell the outcome of an action where the user is. */
  const tell = (text: string, error = false) => {
    if (here.current) setMessage({ text, error });
    else notify(text, error ? ': chưa xong' : '');
  };

  /** One action of the user, up to its end. Nothing else can be pressed meanwhile. */
  const run = async (action: () => Promise<unknown>, text = QUEUED) => {
    setQuestion(null);
    setMessage(null);
    setWaiting(text);
    try {
      await action();
    } catch (e) {
      tell(describeBoardError(e), true);
    } finally {
      setWaiting(null);
    }
  };

  /** @param digest - of the check that the user agreed to */
  const send = async (action: Publish, digest: string) => {
    setWaiting(QUEUED);
    // Asked now: the check may have found the story there, or gone.
    if (engine.storyOf(book.id)) {
      tell(pushedText(await engine.push(book.id, digest)));
    } else if (action === 'push') {
      tell(GONE, true);
    } else if (here.current) {
      await engine.launch({ bookId: book.id, title: book.title, account, ...pace, digest });
      tell('Đã đưa truyện lên server');
    } else {
      // Until it is launched the story is not locked: the user may be uploading it by now.
      tell('Chưa đưa lên server vì bạn rời truyện lúc đang kiểm tra folder: mở truyện rồi bấm lại.', true);
    }
  };

  const publish = (action: Publish) =>
    run(async () => {
      const check = await engine.check(book.id, account);
      if (check.kind === 'invalid') return tell(check.reason, true);
      // Before the risks: there is nothing to push to, so nothing to ask about.
      if (action === 'push' && !engine.storyOf(book.id)) return tell(GONE, true);
      if (check.kind === 'same') return tell('Folder không có gì mới so với lần đẩy trước');
      const risks = riskTexts(check);
      if (risks.length === 0) await send(action, check.digest);
      else if (here.current) setQuestion({ kind: 'publish', action, check });
      else notify(`${risks.join('. ')}. Chưa đẩy gì lên server: mở truyện để xác nhận.`, ': cần xác nhận');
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
          describedBy={why}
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
      {!story && lock !== null && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <p className="text-[11px] text-text-secondary">{lock}</p>
          {/* Not while it is on its way there: then the launch itself tells. */}
          {usable && !queued && (
            <button
              type="button"
              disabled={busy}
              aria-describedby={why}
              onClick={() => void run(() => engine.refresh(), 'Đang hỏi server')}
              className={PLAIN}
            >
              <RefreshCw size={13} /> Hỏi lại server
            </button>
          )}
        </div>
      )}

      {!story && lock === null && usable && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {paceInputs}
          <div className="ml-auto flex items-center gap-3">
            {publishBlock !== null && (
              <p id={blockId} className="text-[11px] text-text-secondary">
                {publishBlock}
              </p>
            )}
            <Tooltip content={publishBlock ?? 'Gửi các chương trong folder và cài đặt của truyện lên server, server đăng dần lên TTC'} side="top">
              <button
                type="button"
                disabled={busy || publishBlock !== null}
                aria-describedby={whyNotPublish}
                onClick={() => void publish('launch')}
                className={GOLD}
              >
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
                  <button
                    type="button"
                    disabled={busy || publishBlock !== null}
                    aria-describedby={whyNotPublish}
                    onClick={() => void publish('push')}
                    className={GOLD}
                  >
                    <CloudUpload size={14} /> Đẩy chương mới
                  </button>
                </Tooltip>
                {story.status === 'paused' || story.status === 'error' ? (
                  <button
                    type="button"
                    disabled={busy}
                    aria-describedby={why}
                    onClick={() => void run(() => engine.resume(book.id))}
                    className={PLAIN}
                  >
                    <Play size={13} /> Chạy lại
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    aria-describedby={why}
                    onClick={() => void run(() => engine.pause(book.id))}
                    className={PLAIN}
                  >
                    <Pause size={13} /> Tạm dừng
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  aria-describedby={why}
                  onClick={() => setQuestion({ kind: 'remove' })}
                  className={DANGER}
                >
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
              <div className="flex-1 basis-72 min-w-0 text-[11px]">
                <p className="text-gold break-words">Chưa lưu: {describeChanges(story.settings, changes)}</p>
                {usable && (
                  <p id={blockId} className="text-text-secondary">
                    {publishBlock}
                  </p>
                )}
              </div>
              <div className="ml-auto flex items-center gap-2">
                <button type="button" disabled={busy} aria-describedby={busy ? stepId : undefined} onClick={undo} className={PLAIN}>
                  Hoàn tác
                </button>
                <button
                  type="button"
                  disabled={busy || !usable}
                  aria-describedby={why}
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
          describedBy={whyNotPublish}
          onConfirm={() => void run(() => send(question.action, question.check.digest))}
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
        <Ask
          confirm="Vẫn lưu"
          disabled={busy || !usable}
          describedBy={why}
          onConfirm={() => void save()}
          onCancel={() => setQuestion(null)}
        >
          Đổi cách chia sẽ chia lại toàn bộ và ghi đè trên TTC các chương đã đăng có thay đổi.
        </Ask>
      )}
      {question?.kind === 'remove' && (
        <Ask
          confirm="Vẫn gỡ"
          disabled={busy || !usable}
          describedBy={why}
          onConfirm={() => void run(() => engine.remove(book.id))}
          onCancel={() => setQuestion(null)}
        >
          Server sẽ xóa các chương đã nhận và thôi đăng truyện này. Các chương đã đăng trên TTC không bị đụng tới.
        </Ask>
      )}

      {step !== null && (
        <p id={stepId} className="text-[11px] text-gold flex items-center gap-1.5">
          <Loader2 size={12} className="motion-safe:animate-spin" /> {step}
        </p>
      )}
      {/* Always in the page, so that the text put in it is announced */}
      <p role="status" className={message && !message.error ? 'text-[11px] break-words text-jade' : 'sr-only'}>
        {message && !message.error ? message.text : null}
      </p>
      {message?.error && (
        <p role="alert" className="text-[11px] break-words text-crimson">
          {message.text}
        </p>
      )}
      {story?.lastError && (
        <p role="alert" className="text-[11px] text-crimson break-words">
          {story.lastError}
        </p>
      )}

      {(!configured || snapshot.error) && (
        <div id={serverId} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-text-secondary">
          <p>{configured ? 'Không hỏi được server, đang hiện trạng thái lần trước' : 'Chưa có API key của server'}</p>
          {configured && (
            <p role="alert" className="text-crimson break-words">
              {snapshot.error}
            </p>
          )}
          {!usable && (
            <button type="button" onClick={() => openSettings(undefined, undefined, 'boardServer')} className={PLAIN}>
              Mở Cài đặt
            </button>
          )}
          {/* The button is not offered while the key may still work: the server may answer in a minute. */}
          {usable && lock !== null && (
            <p className="basis-full">
              Server hỏng lâu mà cần đăng cách khác: xóa API key ở Cài đặt → Server nổi bảng, khi đó ở đây có nút “Bỏ liên kết trên máy này”.
            </p>
          )}
        </div>
      )}
      {!usable && lock !== null && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <button
            type="button"
            disabled={busy}
            aria-describedby={busy ? stepId : undefined}
            onClick={() => engine.forget(book.id)}
            className={DANGER}
          >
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
