import type { BookType } from './types';

// ─── Status filter ─────────────────────────────────────────
export type BookStatus = 'ongoing' | 'full' | 'paused';

export const STATUS_OPTIONS: { value: BookStatus; label: string; icon: string }[] = [
  { value: 'ongoing', label: 'Đang ra', icon: '🟢' },
  { value: 'full', label: 'Hoàn thành', icon: '🔵' },
  { value: 'paused', label: 'Tạm dừng', icon: '🟡' },
];

// ─── Story form choices (create, and edit while pending) ──
export const BOOK_TYPE_OPTIONS: { value: BookType; label: string }[] = [
  { value: 'truyen-cv', label: 'Truyện Convert' },
  { value: 'truyen-dich', label: 'Truyện Dịch' },
  { value: 'sang-tac', label: 'Truyện Sáng Tác' },
];

/** The types in one word, for the tabs and the label of the book list. */
export const BOOK_TYPE_SHORT: Record<BookType, string> = {
  'truyen-cv': 'Convert',
  'truyen-dich': 'Dịch',
  'sang-tac': 'Sáng tác',
};

export const GENDER_OPTIONS: { value: 'Nam' | 'Nữ'; label: string }[] = [
  { value: 'Nam', label: 'Truyện Nam' },
  { value: 'Nữ', label: 'Truyện Nữ' },
];

export const LENGTH_OPTIONS: { value: 'Truyện dài' | 'Truyện ngắn'; label: string }[] = [
  { value: 'Truyện dài', label: 'Truyện dài' },
  { value: 'Truyện ngắn', label: 'Truyện ngắn' },
];

// ─── Short chapters ────────────────────────────────────────
/** TTC refuses chapters under this many words. */
export const SHORT_CHAPTER_WORDS = 500;
/** What the per-book switch does: its tooltip on the toolbar and its description in the settings. */
export const SKIP_SHORT_CHAPTERS_HINT =
  'TTC không nhận chương dưới 500 chữ. Chương dưới 500 chữ (thường là lời tác giả) không được đăng, các chương sau lùi số. Phần cuối của chương bị chia mà dưới 500 chữ thì gộp vào phần trước.';

// ─── Pagination defaults ───────────────────────────────────
export const DEFAULT_BOOKS_LIMIT = 12;
export const DEFAULT_CHAPTERS_LIMIT = 16;
