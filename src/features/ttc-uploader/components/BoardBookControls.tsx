import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CloudUpload, ExternalLink, Loader2, Pause, Play, RefreshCw, Repeat2, Trash2 } from 'lucide-react';
import { useSettingsModal } from '@/features/settings/context/SettingsModalContext';
import { useSettings } from '@/features/settings/hooks/useSettings';
import { Tooltip } from '@/shared/components';
import { notifyUser } from '@/shared/utils/notify';
import { openExternal } from '@/shared/utils/openExternal';
import { useBoard } from '../board';
import { DEFAULT_PACE, SPLIT_FIELDS, diffSettings, pickSettings, sharedFromApp, type Pace } from '../board/boardState';
import { describeBoardError } from '../board/client';
import type { FolderCheck } from '../board/folderCheck';
import { CROWDED_TEXT, boardStatus, describeChanges, isPosting, nextTurnText, pushedText, riskTexts, storyPage } from '../board/format';
import { checkedWindows } from '../board/schedule';
import type { TtcStory } from '../types';
import { CountInput } from './CountInput';
import { ScheduleInputs } from './ScheduleInputs';
import { StoryProgressBar } from './StoryProgressBar';

const PACE_FIELDS = ['initialBatch', 'perTurn', 'turnGapMinutes', 'postWindows'] as const;
const BAD_WINDOWS = 'Khung giờ: mỗi khung phải dài ít nhất 30 phút';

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
  | { kind: 'resync' }
  | { kind: 'remove' };

const BUTTON =
  'px-3 py-1.5 text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 whitespace-nowrap';
const NOTHING_ON_TTC = 'Truyện chưa có chương nào trên TTC';

const GOLD = `${BUTTON} font-bold bg-gold text-bg-primary hover:bg-gold/90`;
const PLAIN = `${BUTTON} font-medium bg-bg-hover border border-border-main text-text-primary hover:border-gold/50`;
const DANGER = `${BUTTON} font-medium bg-crimson/10 text-crimson hover:bg-crimson/20`;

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
  /** The chapter typed in the form of a repost. */
  const [resyncText, setResyncText] = useState('');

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

  const edited: Pace = { ...DEFAULT_PACE, ...(story && pickSettings(story.settings, PACE_FIELDS)), ...paceEdits };
  /** Null while the hours cannot be used as they are chosen. */
  const windows = checkedWindows(edited.postWindows);
  const pace: Pace = { ...edited, postWindows: windows ?? edited.postWindows };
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
  /** The chapter typed for a repost, when it is one that is on TTC. */
  const typed = Number(resyncText);
  const resyncFrom = story && resyncText.trim() !== '' && Number.isInteger(typed) && typed >= 1 && typed <= story.ttcLastChapter ? typed : null;

  const publishBlock = story
    ? unsaved
      ? windows === null
        ? BAD_WINDOWS
        : 'Lưu hoặc hoàn tác cài đặt trước rồi mới đẩy chương mới được'
      : null
    : uploadBusy
      ? 'Truyện đang có tiến trình upload, chờ nó xong hoặc hủy nó trước'
      : !account
        ? 'Chưa rõ tên tài khoản TTC của truyện: đăng nhập lại TTC trước'
        : windows === null
          ? BAD_WINDOWS
          : null;

  // Ids of the texts that say why a button is disabled: its tooltip cannot be reached without a mouse.
  const stepId = `${id}-step`;
  const serverId = `${id}-server`;
  const blockId = `${id}-block`;
  const why = busy ? stepId : usable ? undefined : serverId;
  const noChapters = story !== undefined && story.ttcLastChapter < 1;
  const noChaptersId = `${id}-none`;
  /** Both can hold at once: a command runs, and nothing is on TTC. */
  const whyNoResync = [why, noChapters ? noChaptersId : undefined].filter(Boolean).join(' ') || undefined;
  // A story that does not run holds the request until it runs again.
  const resyncWaits = story !== undefined && (story.status === 'paused' || story.status === 'error' || story.accountStatus === 'needs_login');
  const whyNotPublish = why ?? (publishBlock === null ? undefined : blockId);

  /** Outside of the controls, for a user who left them. */
  const notify = (text: string, state = '') => void notifyUser(`Nổi bảng qua server${state}`, `“${book.title}”: ${text}`);

  /** Tell the outcome of an action where the user is. */
  const tell = (text: string, error = false) => {
    if (here.current) setMessage({ text, error });
    else notify(text, error ? ': chưa xong' : '');
  };

  /**
   * One action of the user, up to its end. Nothing else can be pressed meanwhile. The question it
   * answers goes at once, or with `keepQuestion` only once the action succeeded: what was typed in it
   * stays for another try.
   */
  const run = async (action: () => Promise<unknown>, text = QUEUED, keepQuestion = false) => {
    if (!keepQuestion) setQuestion(null);
    setMessage(null);
    setWaiting(text);
    try {
      await action();
      if (keepQuestion) setQuestion(null);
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

  /** The form of a repost stays, with the number typed, until the server took it. */
  const resync = (from: number) => run(() => engine.requestResync(book.id, from), QUEUED, true);

  const undo = () => {
    engine.undoSettings(book.id);
    setPaceEdits({});
    setMessage(null);
  };

  const paceInput = (field: 'initialBatch' | 'perTurn', text: string, min: number, max: number, tooltip: string) => (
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
        <span className="text-[10px] text-text-dim whitespace-nowrap">chương gốc</span>
      )}
    </div>
  );
  const paceInputs = (
    <>
      {paceInput('initialBatch', 'Đợt đầu', 0, 100_000, 'Số chương gốc (chưa chia) đăng ngay một lượt lúc đầu')}
      {paceInput('perTurn', 'Mỗi lượt', 1, 20, 'Số chương gốc (chưa chia) đăng mỗi lượt')}
    </>
  );
  const scheduleInputs = (
    <ScheduleInputs
      turnGapMinutes={edited.turnGapMinutes}
      postWindows={edited.postWindows}
      // A first batch goes up as the story is put there, and counts as its first post.
      lastPostAt={story ? story.lastBoardPostAt : pace.initialBatch > 0 ? now : null}
      nextTurnAt={story && isPosting(story) && !('turnGapMinutes' in changes || 'postWindows' in changes) ? story.nextTurnAt : null}
      now={now}
      firstBatch={story && story.originalsOnTtc < pace.initialBatch ? { done: story.originalsOnTtc, total: pace.initialBatch } : null}
      disabled={busy || !usable}
      describedBy={why}
      onChange={(edit) => setPaceEdits((edits) => ({ ...edits, ...edit }))}
    />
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
          <div className="basis-full">{scheduleInputs}</div>
        </div>
      )}

      {story && status && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${status.className}`}>{status.text}</span>
            <span className="text-[11px] text-text-dim whitespace-nowrap">
              Lượt kế <span className="text-text-primary tabular-nums">{nextTurnText(story, now)}</span>
              {story.crowded && <span className="text-gold"> · {CROWDED_TEXT}</span>}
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
                  disabled={busy || noChapters}
                  aria-describedby={whyNoResync}
                  onClick={() => {
                    setResyncText('');
                    setQuestion({ kind: 'resync' });
                  }}
                  className={PLAIN}
                >
                  <Repeat2 size={13} /> Đăng lại từ chương…
                </button>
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

          {scheduleInputs}

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StoryProgressBar posted={story.originalsOnTtc} total={story.originalsTotal} className="flex-1 max-w-md" />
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

          {noChapters && (
            <p id={noChaptersId} className="text-[11px] text-text-secondary">
              {NOTHING_ON_TTC}
            </p>
          )}

          {story.resyncFrom != null && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <p className="text-[11px] text-gold">
                Sẽ đăng lại chương {story.resyncFrom} → {story.ttcLastChapter} {resyncWaits ? 'khi truyện chạy lại' : 'ở lượt kế'}.
              </p>
              <button
                type="button"
                disabled={busy || !usable}
                aria-describedby={why}
                onClick={() => void run(() => engine.cancelResync(book.id))}
                className={PLAIN}
              >
                Huỷ
              </button>
            </div>
          )}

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
                  disabled={busy || !usable || windows === null}
                  aria-describedby={why ?? (windows === null ? blockId : undefined)}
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
      {question?.kind === 'resync' && story && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2.5 py-1.5 rounded-lg border border-gold/30 bg-gold/10">
          <div className="flex-1 basis-72 min-w-0 flex flex-col gap-1.5 text-[11px]">
            <label className="flex items-center gap-2 text-text-secondary">
              <span className="whitespace-nowrap">Đăng lại từ chương</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={story.ttcLastChapter}
                step={1}
                value={resyncText}
                onChange={(e) => setResyncText(e.target.value)}
                className="w-24 px-2 py-1 rounded-lg bg-bg-primary border border-border-main text-text-primary tabular-nums focus:outline-none focus:border-gold/50"
              />
            </label>
            {story.resyncFrom != null && (
              <p className="text-text-secondary break-words">Đang chờ đăng lại từ chương {story.resyncFrom}: số nhỏ hơn sẽ được giữ.</p>
            )}
            <p aria-live="polite" className="text-text-secondary break-words empty:hidden">
              {resyncFrom !== null &&
                `Server sẽ ghi đè chương ${resyncFrom} → ${story.ttcLastChapter} trên TTC bằng bản đang có trên server${resyncWaits ? ' khi truyện chạy lại.' : ', ngay ở lượt kế, không chờ lịch.'}`}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => setQuestion(null)} className={PLAIN}>
              Thôi
            </button>
            <button
              type="button"
              disabled={busy || !usable || resyncFrom === null}
              aria-describedby={why}
              onClick={() => resyncFrom !== null && void resync(resyncFrom)}
              className={GOLD}
            >
              Đăng lại
            </button>
          </div>
        </div>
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
