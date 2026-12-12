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
