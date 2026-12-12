/** Numbers of the pictures. `examples.test.ts` runs them through the code of the app. */

export const MAX_WORDS = 1700;
export const MIN_WORDS = 1000;

/** Chapters of 100-word paragraphs, cut with the two numbers above. */
export const SPLIT_EXAMPLES: { total: number; parts: number[] }[] = [
  { total: 5000, parts: [1700, 1700, 1600] },
  { total: 4000, parts: [1700, 2300] },
];

export const VIP_EXAMPLE = {
  price: 90,
  from: 51,
  minWords: 1450,
  chapters: [
    { index: 49, words: 1600, vip: false },
    { index: 50, words: 1600, vip: false },
    { index: 51, words: 1600, vip: true },
    { index: 52, words: 900, vip: false },
    { index: 53, words: 1600, vip: true },
    { index: 54, words: 1600, vip: true },
  ],
};

/** Days without a new chapter until TTC takes a story for abandoned, and from when the app preselects it. */
export const ABANDON_DAYS = 12;
export const REUP_FROM_DAYS = 7;

/** Folders where the two choices of "Sắp xếp" differ. The files are in the order the app reads them. */
export const SORT_EXAMPLES: {
  title: string;
  files: { name: string; chapter: string }[];
  byName: string[];
  byFile: string[];
  right: 'name' | 'file';
}[] = [
  {
    title: 'tên file là ngày dịch, không theo thứ tự chương',
    files: [
      { name: '10-12.txt', chapter: 'Chương 2: Gặp gỡ' },
      { name: '11-12.txt', chapter: 'Chương 1: Xuống núi' },
      { name: '12-12.txt', chapter: 'Chương 3: Vào thành' },
    ],
    byName: ['Chương 1: Xuống núi', 'Chương 2: Gặp gỡ', 'Chương 3: Vào thành'],
    byFile: ['Chương 2: Gặp gỡ', 'Chương 1: Xuống núi', 'Chương 3: Vào thành'],
    right: 'name',
  },
  {
    title: 'truyện có hai quyển, quyển 2 đếm lại từ Chương 1',
    files: [
      { name: '1.txt', chapter: 'Chương 1: Bái sư' },
      { name: '2.txt', chapter: 'Chương 2: Học kiếm' },
      { name: '3.txt', chapter: 'Chương 1: Rời phái' },
      { name: '4.txt', chapter: 'Chương 2: Trả thù' },
    ],
    byName: ['Chương 1: Bái sư', 'Chương 1: Rời phái', 'Chương 2: Học kiếm', 'Chương 2: Trả thù'],
    byFile: ['Chương 1: Bái sư', 'Chương 2: Học kiếm', 'Chương 1: Rời phái', 'Chương 2: Trả thù'],
    right: 'file',
  },
];

/** Two posts a day within two windows, on the first days. */
export const SCHEDULE_EXAMPLE = {
  gapMinutes: 725,
  windows: [
    { from: 7, to: 10 },
    { from: 19, to: 22 },
  ],
  days: [
    ['07:00', '19:05'],
    ['07:10', '19:15'],
    ['07:20', '19:25'],
  ],
};

/** A chapter that arrives while a story has less than its first batch on TTC goes up at once. */
export const FIRST_BATCH_EXAMPLE = { initialBatch: 100, onTtc: 54 };
