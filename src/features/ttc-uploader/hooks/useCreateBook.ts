import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { useSettings } from '@/features/settings/hooks/useSettings';
import { uploadCover } from '../api';
import { aiFillBook, isAiConfigured } from '../ai/client';
import { titleUsesToi } from '../ai/fill';
import { checkCopyright, EMPTY_CREATE_BOOK, fetchCreateBookForm, submitCreateBook } from '../createBookApi';
import { phienAmAuthor } from '../phienAm/phienAm';
import { createStoryProxy, PROXY_UNUSABLE } from '../proxy';
import { detectChapterLookup, detectSource, fetchSourceBook, fetchSourceCover, SOURCE_LABELS } from '../sources';
import type { SourceBook } from '../sources';
import type { BookType, CreateBookData, CreateBookForm, PendingCover } from '../types';

/** Rust commands reject with a bare string, JS code with an Error: show either. */
function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof Error) return e.message || fallback;
  if (typeof e === 'string' && e) return e;
  return fallback;
}

function makeCover(bytes: number[], mime: string): PendingCover {
  const previewUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
  return { bytes, mime, previewUrl };
}

export interface CreateBookResult {
  /** null when TTC's answer did not carry the new story's id. */
  bookId: number | null;
  title: string;
  /** Set when the story was created but its cover could not be uploaded. */
  coverError: string | null;
}

/**
 * State and actions of the "Đăng Truyện Mới" form: loads TTC's form config, runs the
 * AI fill (source site → model), keeps a pending cover, and submits story + cover.
 */
export function useCreateBook() {
  const { settings } = useSettings();
  const ai = settings.ai;
  const aiConfigured = isAiConfigured(ai);
  /** Only the create-story request itself goes through it. */
  const proxy = createStoryProxy(settings.ttcProxy);

  const [form, setForm] = useState<CreateBookForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [data, setData] = useState<CreateBookData>(EMPTY_CREATE_BOOK);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Non-null while the AI fill is running: the current step, shown to the user. */
  const [aiStep, setAiStep] = useState<string | null>(null);
  const [copyright, setCopyright] = useState({ blocked: false, note: '' });
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CreateBookResult | null>(null);
  const [retryingCover, setRetryingCover] = useState(false);

  const [cover, setCover] = useState<PendingCover | null>(null);
  const [loadingCover, setLoadingCover] = useState(false);
  /** Why the source's cover could not be downloaded (the user can retry or pick a file). */
  const [coverError, setCoverError] = useState<string | null>(null);
  /** Cover candidates of the last source read, kept so the download can be retried. */
  const [sourceCoverUrls, setSourceCoverUrls] = useState<string[]>([]);
  /** Bumped per download so a slow, superseded one cannot overwrite a newer cover. */
  const coverRequest = useRef(0);
  /** The source book the form was last filled from ("source:id"), to notice a switch to another book. */
  const filledFrom = useRef<string | null>(null);
  /** Which source book the pending cover depicts; null for an image the user picked from disk. */
  const coverOwner = useRef<string | null>(null);
  /** Owner of the image currently in the cropper (a re-crop keeps the owner of the cover it started from). */
  const cropOwner = useRef<string | null>(null);
  /** Image shown in the cropper; `ownedCropUrl` marks a temporary URL this hook must revoke. */
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const ownedCropUrl = useRef<string | null>(null);
  const coverUrl = useRef<string | null>(null);
  /** The author's name last filled in from the original one: a shown name that differs was typed by the user. */
  const readAuthor = useRef('');
  /** Bumped per reading, so a slow one cannot undo a newer one. */
  const authorRequest = useRef(0);

  // ─── Load form config ─────────────────────────────────────
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const loaded = await fetchCreateBookForm();
        if (mounted) setForm(loaded);
      } catch (e) {
        if (mounted) setLoadError(errorMessage(e, 'Không thể tải form đăng truyện'));
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Object URLs outlive the component unless revoked.
  useEffect(
    () => () => {
      // Invalidate any cover download still in flight so it cannot allocate a new URL.
      coverRequest.current++;
      if (coverUrl.current) URL.revokeObjectURL(coverUrl.current);
      if (ownedCropUrl.current) URL.revokeObjectURL(ownedCropUrl.current);
    },
    [],
  );

  const replaceCover = useCallback((next: PendingCover | null) => {
    if (coverUrl.current) URL.revokeObjectURL(coverUrl.current);
    coverUrl.current = next?.previewUrl ?? null;
    setCover(next);
  }, []);

  // ─── Field setters ────────────────────────────────────────
  const setField = useCallback(<K extends keyof CreateBookData>(name: K, value: CreateBookData[K]) => {
    setData((prev) => ({ ...prev, [name]: value }));
  }, []);

  /** Show the reading of the original name, unless the user typed another name. */
  const showAuthor = useCallback((reading: string) => {
    const previous = readAuthor.current;
    readAuthor.current = reading;
    setData((prev) => (prev.author.trim() === '' || prev.author === previous ? { ...prev, author: reading } : prev));
  }, []);

  /** The original name, typed or pasted: the shown name follows it. */
  const setOriginalAuthor = useCallback(
    async (original: string) => {
      const request = ++authorRequest.current;
      setField('author_original', original);
      try {
        const reading = await phienAmAuthor(original);
        if (request === authorRequest.current) showAuthor(reading);
      } catch {
        // The table could not be loaded: the shown name is typed by hand.
      }
    },
    [setField, showAuthor],
  );

  const setSubCategory = useCallback((index: 0 | 1 | 2, value: string) => {
    setData((prev) => {
      const next: [string, string, string] = [...prev.sub_categories];
      next[index] = value;
      return { ...prev, sub_categories: next };
    });
  }, []);

  /** Same behaviour as the site: an original story is authored by the account itself. */
  const setType = useCallback(
    (type: BookType) => {
      const displayName = form?.displayName ?? '';
      const reading = readAuthor.current;
      setData((prev) => {
        if (type === 'sang-tac') return { ...prev, type, author: displayName || prev.author };
        const wasOwnName = prev.type === 'sang-tac' && prev.author === displayName;
        return { ...prev, type, author: wasOwnName ? reading : prev.author };
      });
    },
    [form],
  );

  // ─── Copyright blocklist check (debounced, like the site) ─
  const cnTitle = data.type === 'sang-tac' ? '' : data.chinese_title.trim();
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (!cnTitle) {
        if (!cancelled) setCopyright({ blocked: false, note: '' });
        return;
      }
      try {
        const checked = await checkCopyright(cnTitle);
        if (!cancelled) setCopyright(checked);
      } catch {
        // The check is advisory; TTC validates again on submit.
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cnTitle]);

  // ─── Cover ────────────────────────────────────────────────
  /**
   * Download the source's cover as the pending cover. Runs in the background (the cover
   * CDNs can be slow) and reports failure through `coverError` instead of rejecting.
   */
  const loadSourceCover = useCallback(
    async (urls: string[], owner: string | null): Promise<boolean> => {
      const request = ++coverRequest.current;
      setLoadingCover(true);
      setCoverError(null);
      try {
        const image = await fetchSourceCover(urls);
        if (request !== coverRequest.current) return false;
        coverOwner.current = owner;
        replaceCover(makeCover(image.bytes, image.mime));
        return true;
      } catch (e) {
        if (request === coverRequest.current) setCoverError(errorMessage(e, 'Không tải được ảnh bìa'));
        return false;
      } finally {
        if (request === coverRequest.current) setLoadingCover(false);
      }
    },
    [replaceCover],
  );

  /** Some cover hosts take 30s+: stop waiting (the download can be retried, or a file picked). */
  const skipSourceCover = useCallback(() => {
    coverRequest.current++;
    setLoadingCover(false);
    setCoverError('Đã bỏ qua ảnh bìa gốc.');
  }, []);

  /**
   * Read the source book behind the link field and apply what needs no model: the
   * Chinese title, the canonical link, the author (original and as shown), and the cover
   * (downloaded in the background). Switching to a different book first clears everything derived from
   * the previous one, so a failure further down cannot leave one book's translation and
   * cover next to another book's source fields.
   */
  const readSource = useCallback(async (): Promise<{ book: SourceBook; key: string }> => {
    const book = await fetchSourceBook(data.chinese_link);
    const reading = await phienAmAuthor(book.author).catch(() => '');
    authorRequest.current++;
    const key = `${book.source}:${book.bookId}`;
    const switchedBook = filledFrom.current !== null && filledFrom.current !== key;
    filledFrom.current = key;
    if (switchedBook) {
      // A download still running for the previous book must not land on this one.
      coverRequest.current++;
      setLoadingCover(false);
      setCoverError(null);
      // A cover the user picked from disk is theirs to keep; one taken from the old book is not.
      if (coverOwner.current !== null) {
        coverOwner.current = null;
        replaceCover(null);
      }
    }

    // The untranslated fields are final as soon as the source answers.
    setData((prev) => ({
      ...prev,
      ...(switchedBook
        ? { title: '', author: '', category: '', sub_categories: ['', '', ''] as [string, string, string], description: '' }
        : {}),
      chinese_title: book.title,
      chinese_link: book.link,
      author_original: book.author,
    }));
    // After a switch the shown name is empty by now, so it is always filled in.
    showAuthor(reading);
    setSourceCoverUrls(book.coverUrls);
    return { book, key };
  }, [data.chinese_link, replaceCover, showAuthor]);

  /** The link field names a book on a supported site (a chapter link counts). */
  const canDownloadSourceCover =
    data.type !== 'sang-tac' && (detectSource(data.chinese_link) !== null || detectChapterLookup(data.chinese_link) !== null);

  /**
   * Download the cover from the source without running the AI: a retry after a failed
   * download, or the only step wanted. The cover candidates of the book already read are
   * reused; any other link is read first (which also fills the Chinese fields).
   */
  const downloadSourceCover = useCallback(async () => {
    if (aiStep || loadingCover) return;
    setError(null);
    setNotice(null);
    const known = detectSource(data.chinese_link);
    const sameBook = known !== null && filledFrom.current === `${known.source}:${known.bookId}`;
    try {
      let urls = sourceCoverUrls;
      let key = filledFrom.current;
      if (!sameBook || !urls.length) {
        setLoadingCover(true);
        setCoverError(null);
        const read = await readSource();
        urls = read.book.coverUrls;
        key = read.key;
        if (!urls.length) throw new Error(`${SOURCE_LABELS[read.book.source]} không có ảnh bìa cho truyện này`);
      }
      if (await loadSourceCover(urls, key)) setNotice('Đã tải ảnh bìa từ trang gốc. Ảnh sẽ được tải lên TTC ngay sau khi truyện được tạo.');
    } catch (e) {
      setLoadingCover(false);
      setCoverError(errorMessage(e, 'Không tải được ảnh bìa từ trang gốc'));
    }
  }, [aiStep, loadingCover, data.chinese_link, sourceCoverUrls, readSource, loadSourceCover]);

  const closeCropper = useCallback(() => {
    if (ownedCropUrl.current) {
      URL.revokeObjectURL(ownedCropUrl.current);
      ownedCropUrl.current = null;
    }
    setCropSrc(null);
  }, []);

  const pickCoverFile = useCallback(async () => {
    try {
      const file = await open({
        multiple: false,
        filters: [{ name: 'Image', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
      });
      if (!file) return;
      const bytes = await invoke<number[]>('ttc_read_local_file', { path: file as string });
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
      ownedCropUrl.current = url;
      cropOwner.current = null;
      setCropSrc(url);
    } catch (e) {
      setError(errorMessage(e, 'Lỗi khi mở file ảnh'));
    }
  }, []);

  const recropCover = useCallback(() => {
    if (!cover) return;
    cropOwner.current = coverOwner.current;
    setCropSrc(cover.previewUrl);
  }, [cover]);

  const handleCropComplete = useCallback(
    async (croppedBytes: number[], mimeType: string) => {
      // A cover chosen by hand wins over a source download still in flight.
      coverRequest.current++;
      setLoadingCover(false);
      setCoverError(null);
      coverOwner.current = cropOwner.current;
      replaceCover(makeCover(croppedBytes, mimeType));
      closeCropper();
    },
    [replaceCover, closeCropper],
  );

  const removeCover = useCallback(() => replaceCover(null), [replaceCover]);

  // ─── AI fill ──────────────────────────────────────────────
  const runAiFill = useCallback(async () => {
    if (!form || aiStep) return;
    setError(null);
    setNotice(null);
    try {
      setAiStep('Đang lấy thông tin truyện gốc...');
      const { book, key: bookKey } = await readSource();
      const sourceLabel = SOURCE_LABELS[book.source];
      // The cover downloads in the background and reports in its own section of the form.
      if (book.coverUrls.length) void loadSourceCover(book.coverUrls, bookKey);

      if (!aiConfigured) {
        setNotice(
          `Đã lấy tên gốc và tác giả từ ${sourceLabel}. Chưa cấu hình API key cho AI nên chưa dịch được tên truyện và văn án.`,
        );
        return;
      }

      setAiStep('AI đang dịch và phân loại...');
      // The AI bar is hidden for "Sáng Tác", so the type here is always a convert or a translation.
      const filled = await aiFillBook(ai, book, form.options, data.type === 'truyen-dich' ? 'truyen-dich' : 'truyen-cv');
      setData((prev) => ({
        ...prev,
        title: filled.title,
        gender: filled.gender || prev.gender,
        category: filled.category || prev.category,
        sub_categories: filled.sub_categories,
        description: filled.description || prev.description,
      }));

      // All four tags are mandatory on TTC; name the ones the model failed to pick.
      const missing = [
        filled.category ? '' : 'Thể loại',
        filled.sub_categories[0] ? '' : 'Tính cách',
        filled.sub_categories[1] ? '' : 'Bối cảnh',
        filled.sub_categories[2] ? '' : 'Lưu phái',
      ].filter(Boolean);
      setNotice(
        [
          `Đã điền từ ${sourceLabel}.`,
          filled.synopsisBlocked
            ? 'Bộ lọc nội dung của nhà cung cấp AI chặn văn án của truyện này, nên Giới thiệu chưa được dịch: hãy dịch tay, hoặc đổi nhà cung cấp / model trong Cài đặt → AI. Các trường khác được điền từ tên truyện và nhãn gốc.'
            : '',
          missing.length ? `AI chưa chọn được: ${missing.join(', ')}. Các mục này bắt buộc, hãy chọn tay.` : '',
          // The prompt forbids it; say so when the model slips anyway.
          titleUsesToi(filled.title) ? 'Tên truyện còn chữ “Tôi”: quy ước là dùng “Ta”, hãy sửa lại.' : '',
          'Hãy kiểm tra lại trước khi đăng.',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (e) {
      setError(errorMessage(e, 'AI điền thất bại'));
    } finally {
      setAiStep(null);
    }
  }, [form, aiStep, data.type, ai, aiConfigured, readSource, loadSourceCover]);

  // ─── Submit ───────────────────────────────────────────────
  /** Create the story, then upload the pending cover. Resolves with null when creation failed. */
  const submit = useCallback(async (): Promise<CreateBookResult | null> => {
    if (!form || submitting) return null;
    if (copyright.blocked) {
      setError('Tên tiếng Trung này nằm trong danh sách bản quyền bị chặn của TTC.');
      return null;
    }
    // Turned on but unusable: sending it direct would meet the very limit the proxy is for.
    if (proxy.kind === 'bad') {
      setError(PROXY_UNUSABLE);
      return null;
    }

    setSubmitting(true);
    setError(null);
    try {
      const bookId = await submitCreateBook(form.csrfToken, data, proxy.kind === 'on' ? proxy.url : null);

      let coverError: string | null = null;
      if (cover) {
        if (bookId === null) {
          coverError = 'TTC không trả về ID truyện vừa tạo';
        } else {
          try {
            await uploadCover(bookId, cover.bytes, cover.mime);
          } catch (e) {
            coverError = errorMessage(e, 'Lỗi không rõ');
          }
        }
      }

      const created: CreateBookResult = { bookId, title: data.title.trim(), coverError };
      setResult(created);
      return created;
    } catch (e) {
      setError(errorMessage(e, 'Lỗi khi đăng truyện'));
      return null;
    } finally {
      setSubmitting(false);
    }
  }, [form, submitting, copyright.blocked, proxy, data, cover]);

  /**
   * Upload the pending cover again for the story that was just created. TTC's gateway
   * sometimes times out on the cover request (HTTP 504) after the story itself went
   * through; the image is still in memory, so only that request is repeated.
   * Resolves with the updated result on success, null otherwise.
   */
  const retryCoverUpload = useCallback(async (): Promise<CreateBookResult | null> => {
    if (!result || result.bookId === null || !cover || retryingCover) return null;
    setRetryingCover(true);
    try {
      await uploadCover(result.bookId, cover.bytes, cover.mime);
      const done: CreateBookResult = { ...result, coverError: null };
      setResult(done);
      return done;
    } catch (e) {
      setResult({ ...result, coverError: errorMessage(e, 'Lỗi không rõ') });
      return null;
    } finally {
      setRetryingCover(false);
    }
  }, [result, cover, retryingCover]);

  return {
    form,
    loading,
    loadError,
    data,
    error,
    notice,
    aiStep,
    aiConfigured,
    proxy,
    copyright,
    submitting,
    result,
    retryingCover,
    /** Only possible when TTC told us which story it created and the image is still held. */
    canRetryCoverUpload: !!result && result.bookId !== null && !!cover,
    cover,
    loadingCover,
    coverError,
    canDownloadSourceCover,
    cropSrc,
    setField,
    setOriginalAuthor,
    setSubCategory,
    setType,
    runAiFill,
    pickCoverFile,
    recropCover,
    removeCover,
    downloadSourceCover,
    skipSourceCover,
    closeCropper,
    handleCropComplete,
    submit,
    retryCoverUpload,
  };
}
