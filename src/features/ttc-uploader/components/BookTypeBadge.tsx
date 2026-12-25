import { BOOK_TYPE_OPTIONS, BOOK_TYPE_SHORT } from '../constants';
import type { BookType } from '../types';

const TYPE_CLASS: Record<BookType, string> = {
  'truyen-dich': 'border-jade/40 bg-jade/10 text-jade',
  'truyen-cv': 'border-white/20 bg-white/[0.06] text-text-secondary',
  'sang-tac': 'border-white/20 bg-white/[0.06] text-text-secondary',
};

/** The type a story was posted with, in one word; nothing for a type TTC does not name. */
export function BookTypeBadge({ type }: { type: string | null | undefined }) {
  const option = BOOK_TYPE_OPTIONS.find((o) => o.value === type);
  if (!option) return null;
  return (
    <span
      title={`Loại truyện: ${option.label}`}
      className={`flex-shrink-0 px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${TYPE_CLASS[option.value]}`}
    >
      {BOOK_TYPE_SHORT[option.value]}
    </span>
  );
}
