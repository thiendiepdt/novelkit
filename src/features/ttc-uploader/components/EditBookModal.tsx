import { useState, useEffect } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { AlertTriangle, Check, Clock, ImageDown, RotateCw, Sparkles } from 'lucide-react';
import { Select } from '@/shared/components';
import { useSettingsModal } from '@/features/settings/context/SettingsModalContext';
import { fetchEditBookForm, submitEditBookForm, uploadCover } from '../api';
import { titleUsesToi } from '../ai/fill';
import { BOOK_TYPE_OPTIONS, GENDER_OPTIONS, LENGTH_OPTIONS } from '../constants';
import { useSourceRefill } from '../hooks/useSourceRefill';
import { SOURCE_LABELS } from '../sources';
import type { EditBookForm, EditBookData } from '../types';
import { CoverCropperModal } from './CoverCropperModal';
import { Segmented } from './Segmented';
import { TitleCaseInput } from './TitleCaseInput';

interface EditBookModalProps {
  bookId: number;
  /**
   * The story still waits for approval: TTC lets every field be edited then (title, type,
   * Chinese source...), not only the ones an approved story keeps open.
   */
  pending?: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const INPUT_CLASS =
  'w-full px-3 py-2 bg-bg-hover border border-border-main rounded-lg text-sm text-text-primary focus:outline-none focus:border-gold/50';
const LABEL_CLASS = 'text-xs text-text-dim font-medium uppercase tracking-wider block';

/** Rust commands reject with a bare string (e.g. "HTTP 504 Gateway Timeout"), JS code with an Error. */
function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  return fallback;
}

export function EditBookModal({ bookId, pending = false, onClose, onSuccess }: EditBookModalProps) {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The cropped image of an upload that failed, kept so it can be re-sent as is. */
  const [failedCover, setFailedCover] = useState<{ bytes: number[]; mime: string } | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  /** A cover upload went through: the list must be refreshed when this modal closes. */
  const [coverChanged, setCoverChanged] = useState(false);

  const [formConfig, setFormConfig] = useState<EditBookForm | null>(null);
  const [formData, setFormData] = useState<EditBookData | null>(null);

  // Re-fill from the story's source site: AI fill again, or its cover again.
  const refill = useSourceRefill(formData?.chinese_link ?? '', formConfig?.options ?? null, formData?.type ?? '');
  const { openSettings } = useSettingsModal();
  const [refillNotice, setRefillNotice] = useState<string | null>(null);
  /** The model's title for the story; applied only on request, titles of existing stories are not changed quietly. */
  const [suggestedTitle, setSuggestedTitle] = useState<string | null>(null);
  const busy = submitting || uploadingCover || refill.step !== null;
  const isOriginal = formData?.type === 'sang-tac';

  useEffect(() => {
    let mounted = true;

    const loadData = async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await fetchEditBookForm(bookId);
        if (mounted) {
          setFormConfig(data);
          setFormData(data.data);
        }
      } catch (err: unknown) {
        if (mounted) {
          setError(errorMessage(err, 'Không thể tải thông tin truyện'));
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    loadData();
    return () => { mounted = false; };
  }, [bookId]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => prev ? { ...prev, [name]: value } : null);
  };

  const setField = (name: keyof EditBookData, value: string) => {
    setFormData(prev => prev ? { ...prev, [name]: value } : null);
  };

  const handleSubCategoryChange = (index: number, value: string) => {
    setFormData(prev => {
      if (!prev) return null;
      const newSubs = [...prev.sub_categories];
      newSubs[index] = value;
      return { ...prev, sub_categories: newSubs };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formConfig || !formData) return;

    try {
      setSubmitting(true);
      setError(null);
      await submitEditBookForm(formConfig.actionUrl, formConfig.csrfToken, formData);
      onSuccess();
    } catch (err: unknown) {
      setError(errorMessage(err, 'Lỗi khi cập nhật truyện'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleUploadCover = async () => {
    try {
      const file = await open({
        multiple: false,
        filters: [{ name: 'Image', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
      });
      if (!file) return;

      const fileBytes = await invoke<number[]>('ttc_read_local_file', { path: file as string });
      const blob = new Blob([new Uint8Array(fileBytes)]);
      const url = URL.createObjectURL(blob);
      setCropImageSrc(url);
    } catch (err: unknown) {
      setError(errorMessage(err, 'Lỗi khi mở file ảnh'));
    }
  };

  /**
   * Send a cropped cover to TTC. TTC's gateway sometimes times out on this request
   * (HTTP 504), so a failure keeps the image for `retryCoverUpload` instead of making
   * the user pick and crop it again.
   */
  const uploadCoverBytes = async (bytes: number[], mime: string) => {
    setUploadingCover(true);
    setCoverError(null);
    try {
      await uploadCover(bookId, bytes, mime);
      setFailedCover(null);
      // Stay open: the user may still be editing (e.g. after an AI re-fill). The list is
      // refreshed when the modal closes.
      setCoverChanged(true);
    } catch (err: unknown) {
      setFailedCover({ bytes, mime });
      setCoverError(errorMessage(err, 'Lỗi khi upload ảnh bìa'));
    } finally {
      setUploadingCover(false);
    }
  };

  const handleCropComplete = async (croppedBytes: number[], mimeType: string) => {
    // Close the cropper first: left open, it would cover the upload status and any error.
    if (cropImageSrc) URL.revokeObjectURL(cropImageSrc);
    setCropImageSrc(null);
    await uploadCoverBytes(croppedBytes, mimeType);
  };

  const retryCoverUpload = () => {
    if (failedCover) void uploadCoverBytes(failedCover.bytes, failedCover.mime);
  };

  /** A cover upload is already saved on TTC, so closing after one must still refresh the list. */
  const handleClose = () => {
    if (coverChanged) onSuccess();
    else onClose();
  };

  /** Download the cover from the source site and open it in the cropper, like a picked file. */
  const handleSourceCover = async () => {
    const image = await refill.downloadCover();
    if (!image) return;
    const url = URL.createObjectURL(new Blob([new Uint8Array(image.bytes)], { type: image.mime }));
    setCropImageSrc(url);
  };

  /** Run the AI fill again on the source and put the result into the form (not saved until "Lưu Thay Đổi"). */
  const handleAiRefill = async () => {
    setRefillNotice(null);
    setSuggestedTitle(null);
    const result = await refill.aiRefill();
    if (!result || !formData) return;
    const { filled, author, book } = result;

    setFormData((prev) =>
      prev
        ? {
            ...prev,
            author: author || prev.author,
            category: filled.category || prev.category,
            // Positional [tính cách, bối cảnh, lưu phái]; keep what the model could not pick.
            sub_categories: filled.sub_categories.map((value, i) => value || prev.sub_categories[i] || ''),
            description: filled.description || prev.description,
          }
        : prev,
    );
    if (filled.title && filled.title !== formData.title) setSuggestedTitle(filled.title);

    const missing = [
      filled.category ? '' : 'Thể loại',
      filled.sub_categories[0] ? '' : 'Tính cách',
      filled.sub_categories[1] ? '' : 'Bối cảnh',
      filled.sub_categories[2] ? '' : 'Lưu phái',
    ].filter(Boolean);
    setRefillNotice(
      [
        `Đã điền lại từ ${SOURCE_LABELS[book.source]}. Kiểm tra rồi bấm Lưu Thay Đổi.`,
        filled.synopsisBlocked
          ? 'Bộ lọc nội dung của nhà cung cấp AI chặn văn án của truyện này, nên Giới thiệu được giữ nguyên.'
          : '',
        missing.length ? `AI chưa chọn được: ${missing.join(', ')}, giữ giá trị cũ.` : '',
        filled.title && titleUsesToi(filled.title) ? 'Tên AI gợi ý còn chữ “Tôi”: quy ước là dùng “Ta”.' : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  const applySuggestedTitle = () => {
    if (!suggestedTitle) return;
    setFormData((prev) => (prev ? { ...prev, title: suggestedTitle } : prev));
    setSuggestedTitle(null);
  };

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70" style={{ animation: 'overlayIn 0.2s ease-out' }}>
      <div
        className="bg-bg-card border border-border-main rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl"
        style={{ animation: 'slideUp 0.3s ease-out' }}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-border-main flex justify-between items-center flex-shrink-0 bg-bg-hover/30 rounded-t-xl">
          <h2 className="text-lg font-bold text-text-primary flex items-center gap-2">
            <span className="text-gold">✏</span> Cập Nhật Truyện
          </h2>
          <button
            onClick={handleClose}
            aria-label="Đóng"
            className="text-text-dim hover:text-crimson transition-colors w-8 h-8 flex items-center justify-center rounded hover:bg-bg-hover"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 relative min-h-[300px]">
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-bg-card/90 z-10">
              <div className="flex flex-col items-center gap-3">
                <div className="w-8 h-8 border-4 border-border-main border-t-gold rounded-full animate-spin"></div>
                <span className="text-sm text-text-secondary">Đang tải thông tin...</span>
              </div>
            </div>
          )}

          {error && !formConfig && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-crimson text-sm bg-crimson/10 px-4 py-2 rounded-lg border border-crimson/30">
                {error}
              </div>
            </div>
          )}

          {formConfig && formData && (
            <form id="editBookForm" onSubmit={handleSubmit} className="flex flex-col gap-6">

              {/* Error Alert */}
              {error && (
                <div className="p-3 bg-crimson/10 border border-crimson/30 rounded-lg text-sm text-crimson mb-2">
                  {error}
                </div>
              )}

              {/* Read-only info banner (an approved story); a pending story edits these fields below */}
              <div className="flex flex-wrap gap-4 p-3 bg-bg-hover/50 rounded-lg border border-border-main text-xs">
                {pending ? (
                  <div className="w-full flex items-center gap-1.5 text-gold">
                    <Clock size={12} className="flex-shrink-0" />
                    Truyện đang chờ duyệt: sửa được mọi thông tin, kể cả tên truyện, loại truyện và nguồn tiếng Trung.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-1 w-[45%]">
                      <span className="text-text-dim font-medium uppercase tracking-wider text-[10px]">Tên truyện</span>
                      <span className="text-text-secondary font-semibold">{formData.title}</span>
                    </div>
                    <div className="flex flex-col gap-1 w-[45%]">
                      <span className="text-text-dim font-medium uppercase tracking-wider text-[10px]">Tên tiếng trung</span>
                      <span className="text-text-secondary">{formData.chinese_title || 'N/A'}</span>
                    </div>
                    <div className="flex flex-col gap-1 w-[45%] mt-2">
                      <span className="text-text-dim font-medium uppercase tracking-wider text-[10px]">Giới tính & Loại</span>
                      <span className="text-text-secondary">{formData.gender} • {formData.type === 'truyen-dich' ? 'Truyện Dịch' : formData.type === 'truyen-cv' ? 'Truyện Convert' : 'Sáng Tác'} • {formData.story_length}</span>
                    </div>
                    <div className="flex flex-col gap-1 w-[45%] mt-2">
                      <span className="text-text-dim font-medium uppercase tracking-wider text-[10px]">Link gốc</span>
                      <a href={formData.chinese_link} target="_blank" rel="noreferrer" className="text-gold hover:underline truncate">
                        {formData.chinese_link || 'Không có'}
                      </a>
                    </div>
                  </>
                )}

                <div className="flex flex-col gap-2 w-full mt-2 border-t border-border-main/30 pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-text-dim font-medium uppercase tracking-wider text-[10px]">Ảnh bìa</span>
                    <div className="flex flex-wrap gap-2">
                      {refill.canUseSource && (
                        <button
                          type="button"
                          onClick={handleSourceCover}
                          disabled={busy}
                          title="Tải lại ảnh bìa từ trang gốc theo Link gốc, rồi cắt và tải lên TTC"
                          className="px-3 py-1.5 bg-gold/10 text-gold border border-gold/30 text-xs font-bold rounded-lg hover:bg-gold/20 transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-2"
                        >
                          {refill.step && !uploadingCover ? (
                            <>
                              <div className="w-3 h-3 border-2 border-gold border-t-transparent rounded-full animate-spin"></div>
                              {refill.step}
                            </>
                          ) : (
                            <>
                              <ImageDown size={12} /> Tải ảnh bìa từ nguồn
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleUploadCover}
                        disabled={busy}
                        className="px-3 py-1.5 bg-purple/10 text-purple border border-purple/20 text-xs font-bold rounded-lg hover:bg-purple/20 hover:border-purple/30 transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-2"
                      >
                        {uploadingCover ? (
                          <>
                            <div className="w-3 h-3 border-2 border-purple border-t-transparent rounded-full animate-spin"></div>
                            Đang tải lên...
                          </>
                        ) : (
                          '📸 Đổi ảnh bìa'
                        )}
                      </button>
                    </div>
                  </div>
                  {coverChanged && !uploadingCover && !coverError && (
                    <div className="flex items-center gap-1.5 text-jade">
                      <Check size={12} /> Đã cập nhật ảnh bìa trên TTC.
                    </div>
                  )}
                  {coverError && !uploadingCover && (
                    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-2 bg-crimson/10 border border-crimson/30 rounded-lg text-crimson">
                      <span className="break-words min-w-0">Tải ảnh bìa thất bại: {coverError}</span>
                      {failedCover && (
                        <button
                          type="button"
                          onClick={retryCoverUpload}
                          className="px-3 py-1.5 bg-gold/10 text-gold border border-gold/30 text-xs font-bold rounded-lg hover:bg-gold/20 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <RotateCw size={12} /> Thử lại tải ảnh bìa
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* AI re-fill from the source site */}
              {refill.canUseSource && (
                <div className="p-4 rounded-lg border border-purple/30 bg-purple/5 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold text-purple">
                      <Sparkles size={16} /> AI điền lại từ link gốc
                    </div>
                    <button
                      type="button"
                      onClick={handleAiRefill}
                      disabled={busy || !refill.aiConfigured}
                      className="px-4 py-1.5 bg-purple/20 text-purple border border-purple/40 text-xs font-bold rounded-lg hover:bg-purple/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center gap-2"
                    >
                      {refill.step ? (
                        <div className="w-3 h-3 border-2 border-purple border-t-transparent rounded-full animate-spin"></div>
                      ) : (
                        <Sparkles size={12} />
                      )}
                      AI điền lại
                    </button>
                  </div>
                  <p className="text-xs text-text-secondary">
                    Đọc lại trang gốc theo Link gốc, rồi AI dịch lại tác giả, văn án và chọn lại thể loại. Kết quả chỉ được điền
                    vào form, chưa lưu lên TTC cho tới khi bạn bấm Lưu Thay Đổi.
                  </p>
                  {refill.step && <div className="text-xs text-purple animate-pulse">{refill.step}</div>}
                  {!refill.aiConfigured && (
                    <div className="text-xs text-text-secondary flex flex-wrap items-center gap-x-2 gap-y-1">
                      <AlertTriangle size={12} className="text-gold" />
                      Chưa cấu hình API key cho AI.
                      <button
                        type="button"
                        onClick={() => openSettings(undefined, undefined, 'ai')}
                        className="text-gold hover:underline font-semibold cursor-pointer"
                      >
                        Mở cài đặt AI
                      </button>
                    </div>
                  )}
                  {refill.error && (
                    <div role="alert" className="p-2 bg-crimson/10 border border-crimson/30 rounded-lg text-xs text-crimson break-words">
                      {refill.error}
                    </div>
                  )}
                  {refillNotice && (
                    <div className="p-2 bg-jade/10 border border-jade/30 rounded-lg text-xs text-jade break-words">{refillNotice}</div>
                  )}
                  {suggestedTitle && (
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2 bg-bg-hover rounded-lg border border-border-main text-xs">
                      <span className="text-text-secondary min-w-0 break-words">
                        AI gợi ý tên truyện: <strong className="text-text-primary">“{suggestedTitle}”</strong>
                      </span>
                      <button
                        type="button"
                        onClick={applySuggestedTitle}
                        className="px-3 py-1 bg-gold/10 text-gold border border-gold/30 font-bold rounded-lg hover:bg-gold/20 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Dùng tên này
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Editable Fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
                {/* The fields TTC locks once a story is approved, in the order of its create form */}
                {pending && (
                  <>
                    <div className="space-y-2 md:col-span-2">
                      <label className={LABEL_CLASS}>Loại truyện</label>
                      <Segmented label="Loại truyện" value={formData.type} onChange={(v) => setField('type', v)} options={BOOK_TYPE_OPTIONS} />
                    </div>
                    <div className="space-y-2 md:col-span-2">
                      <label className={LABEL_CLASS}>
                        Tên truyện <span className="text-crimson">*</span>
                      </label>
                      <TitleCaseInput
                        name="title"
                        value={formData.title}
                        onValueChange={(v) => setField('title', v)}
                        placeholder="Tên tiếng Việt"
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <label className={LABEL_CLASS}>Giới tính</label>
                      <Segmented label="Giới tính" value={formData.gender} onChange={(v) => setField('gender', v)} options={GENDER_OPTIONS} />
                    </div>
                    <div className="space-y-2">
                      <label className={LABEL_CLASS}>Độ dài</label>
                      <Segmented
                        label="Độ dài"
                        value={formData.story_length}
                        onChange={(v) => setField('story_length', v)}
                        options={LENGTH_OPTIONS}
                      />
                    </div>
                    {/* "Sáng Tác" stories have no Chinese source: TTC hides these, like its create form */}
                    {!isOriginal && (
                      <>
                        <div className="space-y-2">
                          <label className={LABEL_CLASS}>
                            Tên tiếng Trung <span className="text-crimson">*</span>
                          </label>
                          <input
                            type="text"
                            name="chinese_title"
                            value={formData.chinese_title}
                            onChange={handleChange}
                            placeholder="Tên tiếng Trung"
                            required
                            className={INPUT_CLASS}
                          />
                        </div>
                        <div className="space-y-2">
                          <label className={LABEL_CLASS}>
                            Link tiếng Trung <span className="text-crimson">*</span>
                          </label>
                          <input
                            type="url"
                            name="chinese_link"
                            value={formData.chinese_link}
                            onChange={handleChange}
                            placeholder="Link tiếng Trung"
                            required
                            className={INPUT_CLASS}
                          />
                        </div>
                      </>
                    )}
                  </>
                )}

                <div className={`space-y-2 ${pending && isOriginal ? 'md:col-span-2' : ''}`}>
                  <label className={LABEL_CLASS}>
                    Tên tác giả hiển thị <span className="text-crimson">*</span>
                  </label>
                  <TitleCaseInput name="author" value={formData.author} onValueChange={(v) => setField('author', v)} required />
                </div>
                {pending && !isOriginal && (
                  <div className="space-y-2">
                    <label className={LABEL_CLASS}>
                      Tên gốc tác giả <span className="text-crimson">*</span>
                    </label>
                    <TitleCaseInput
                      name="author_original"
                      value={formData.author_original}
                      onValueChange={(v) => setField('author_original', v)}
                      placeholder="Tên gốc tác giả"
                      required
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <label className="text-xs text-text-dim font-medium uppercase tracking-wider block">
                    Thể loại <span className="text-crimson">*</span>
                  </label>
                  <Select
                    name="category"
                    value={formData.category}
                    onChange={handleChange as React.ChangeEventHandler<HTMLSelectElement>}
                    required
                    fullWidth
                    className="text-sm"
                  >
                    <option value="" disabled>Vui lòng chọn thể loại</option>
                    {formConfig.options.categories.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </Select>
                </div>

                {/* Tính cách */}
                <div className="space-y-2">
                  <label className="text-xs text-text-dim font-medium uppercase tracking-wider block">Tính cách</label>
                  <Select
                    value={formData.sub_categories[0] || ''}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) => handleSubCategoryChange(0, e.target.value)}
                    fullWidth
                    className="text-sm"
                  >
                    <option value="">Vui lòng chọn tính cách</option>
                    {formConfig.options.subCategoriesTichCach.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </Select>
                </div>

                {/* Bối cảnh */}
                <div className="space-y-2">
                  <label className="text-xs text-text-dim font-medium uppercase tracking-wider block">Bối cảnh</label>
                  <Select
                    value={formData.sub_categories[1] || ''}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) => handleSubCategoryChange(1, e.target.value)}
                    fullWidth
                    className="text-sm"
                  >
                    <option value="">Vui lòng chọn bối cảnh</option>
                    {formConfig.options.subCategoriesBoiCanh.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </Select>
                </div>

                {/* Lưu phái: full width unless the extra fields of a pending story already fill the row */}
                <div className={`space-y-2 ${pending ? '' : 'md:col-span-2'}`}>
                  <label className="text-xs text-text-dim font-medium uppercase tracking-wider block">Lưu phái</label>
                  <Select
                    value={formData.sub_categories[2] || ''}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) => handleSubCategoryChange(2, e.target.value)}
                    fullWidth
                    className="text-sm"
                  >
                    <option value="">Vui lòng chọn lưu phái</option>
                    {formConfig.options.subCategoriesLuuPhai.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </Select>
                </div>

                {/* Giới thiệu */}
                <div className="space-y-2 md:col-span-2">
                  <label className="text-xs text-text-dim font-medium uppercase tracking-wider block">Giới thiệu</label>
                  <textarea
                    name="description"
                    value={formData.description}
                    onChange={handleChange}
                    rows={8}
                    className="w-full px-3 py-3 bg-bg-hover border border-border-main rounded-lg text-sm text-text-primary focus:outline-none focus:border-gold/50 resize-y"
                    placeholder="Nhập nội dung giới thiệu truyện..."
                  />
                </div>

                {/* Trạng thái (Segmented Control style) */}
                <div className="space-y-3 md:col-span-2 bg-bg-primary p-4 rounded-lg border border-gold/20">
                  <label className="text-xs text-gold font-bold uppercase tracking-wider block">Tình trạng truyện</label>
                  <div className="flex gap-3">
                    <label className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border cursor-pointer transition-all ${formData.status === 'ongoing' ? 'bg-gold/10 border-gold text-gold font-semibold shadow-[0_0_10px_rgba(201,169,110,0.2)]' : 'bg-bg-hover border-border-main text-text-secondary hover:border-text-dim'}`}>
                      <input type="radio" name="status" value="ongoing" checked={formData.status === 'ongoing'} onChange={handleChange} className="hidden" />
                      <span>✍ Còn tiếp</span>
                    </label>
                    <label className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border cursor-pointer transition-all ${formData.status === 'paused' ? 'bg-text-dim/20 border-text-dim text-text-primary font-semibold' : 'bg-bg-hover border-border-main text-text-secondary hover:border-text-dim'}`}>
                      <input type="radio" name="status" value="paused" checked={formData.status === 'paused'} onChange={handleChange} className="hidden" />
                      <span>⏸ Tạm dừng</span>
                    </label>
                    <label className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border cursor-pointer transition-all ${formData.status === 'full' ? 'bg-jade/10 border-jade text-jade font-semibold shadow-[0_0_10px_rgba(0,200,83,0.2)]' : 'bg-bg-hover border-border-main text-text-secondary hover:border-text-dim'}`}>
                      <input type="radio" name="status" value="full" checked={formData.status === 'full'} onChange={handleChange} className="hidden" />
                      <span className="flex items-center gap-1.5"><Check size={14} /> Hoàn thành</span>
                    </label>
                  </div>
                </div>

              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-border-main flex justify-end gap-3 bg-bg-hover/50 rounded-b-xl flex-shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
            disabled={submitting}
          >
            {coverChanged ? 'Đóng' : 'Hủy'}
          </button>
          <button
            type="submit"
            form="editBookForm"
            disabled={busy || loading || !formConfig}
            className="px-6 py-2 bg-gold text-bg-primary font-bold text-sm rounded-lg hover:bg-gold/90 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_0_15px_rgba(201,169,110,0.3)] hover:shadow-[0_0_20px_rgba(201,169,110,0.5)] flex items-center gap-2"
          >
            {submitting ? (
              <>
                <div className="w-4 h-4 border-2 border-bg-primary border-t-transparent rounded-full animate-spin"></div>
                Đang lưu...
              </>
            ) : (
              'Lưu Thay Đổi'
            )}
          </button>
        </div>
      </div>
    </div>

    {cropImageSrc && (
      <CoverCropperModal
        imageSrc={cropImageSrc}
        onClose={() => {
          URL.revokeObjectURL(cropImageSrc);
          setCropImageSrc(null);
        }}
        onCropComplete={handleCropComplete}
      />
    )}
    </>
  );
}
