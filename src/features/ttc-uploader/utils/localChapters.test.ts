import { describe, it, expect } from 'vitest';
import { applyChapterPrices, parseLocalChapters, parseLocalFolder, type LocalParseOptions } from './localChapters';
import type { ParsedChapter } from '../types';

const OPTS: LocalParseOptions = {
  enableSplit: false,
  maxWords: 1700,
  minWords: 1000,
  roundUp: false,
  splitFromChapter: 1,
  localSortMode: 'name',
  fileFirstLineTitle: false,
  skipChapters: 0,
  skipShortChapters: false,
};

const FILES = [
  { name: '2.txt', text: 'Chương 2: Hai\n\nNội dung hai' },
  { name: '1.txt', text: 'Chương 1: Một\n\nNội dung một' },
];

describe('parseLocalChapters', () => {
  it('numbers chapters by title in name mode', () => {
    const chapters = parseLocalChapters(FILES, OPTS);
    expect(chapters.map(c => [c.index, c.title])).toEqual([
      [1, 'Chương 1: Một'],
      [2, 'Chương 2: Hai'],
    ]);
  });

  it('starts numbering after the skipped chapters', () => {
    const chapters = parseLocalChapters(FILES, { ...OPTS, skipChapters: 10 });
    expect(chapters.map(c => c.index)).toEqual([11, 12]);
  });

  it('keeps the parts of one chapter together when two chapters have the same title', () => {
    const body = (w: string, paragraphs: number) => Array.from({ length: paragraphs }, () => Array(10).fill(w).join(' ')).join('\n\n');
    const files = [{ name: '1.txt', text: `Chương 1\n\n${body('một', 4)}\n\nChương 1\n\n${body('hai', 6)}` }];
    const chapters = parseLocalChapters(files, { ...OPTS, enableSplit: true, maxWords: 20, minWords: 0 });
    expect(chapters.map(c => [c.index, c.title])).toEqual([
      [1, 'Chương 1 (1/2)'], [2, 'Chương 1 (2/2)'],
      [3, 'Chương 1 (1/3)'], [4, 'Chương 1 (2/3)'], [5, 'Chương 1 (3/3)'],
    ]);
    expect(chapters[1].content.startsWith('một')).toBe(true);
  });
  it('returns nothing for an empty folder', () => {
    expect(parseLocalChapters([], OPTS)).toEqual([]);
  });
});

describe('parseLocalFolder', () => {
  const words = (n: number) => Array(n).fill('chữ').join(' ');
  const ON = { ...OPTS, skipShortChapters: true };
  const oneFile = (...paragraphs: number[]) => [{ name: '1.txt', text: `Chương 1: Một\n\n${paragraphs.map(words).join('\n\n')}` }];
  const WITH_NOTE = [
    { name: '1.txt', text: `Chương 1: Một\n\n${words(600)}` },
    { name: '2.txt', text: `Chương 2: Lời tác giả\n\n${words(100)}` },
    { name: '3.txt', text: `Chương 3: Ba\n\n${words(700)}` },
  ];
  const expectNoteLeftOut = (opts: LocalParseOptions, files = WITH_NOTE) => {
    const note = parseLocalChapters(WITH_NOTE, OPTS)[1];
    const { chapters, skipped } = parseLocalFolder(files, opts);
    expect(chapters.map(c => [c.index, c.title])).toEqual([[1, 'Chương 1: Một'], [2, 'Chương 3: Ba']]);
    expect(skipped).toEqual([{ title: 'Chương 2: Lời tác giả', word_count: note.word_count, file_name: 'local_folder', after: 1 }]);
  };

  it('leaves out whole chapters under 500 words and numbers the rest on', () => {
    expectNoteLeftOut(ON);
  });

  it('keeps a chapter of exactly 500 words and leaves out 499', () => {
    // The word count includes the 4 words of the title.
    const files = [{ name: '1.txt', text: `Chương 1: Đủ chữ\n\n${words(496)}\n\nChương 2: Thiếu chữ\n\n${words(495)}` }];
    expect(parseLocalChapters(files, OPTS).map(c => c.word_count)).toEqual([500, 499]);
    const { chapters, skipped } = parseLocalFolder(files, ON);
    expect(chapters.map(c => c.word_count)).toEqual([500]);
    expect(skipped.map(c => c.word_count)).toEqual([499]);
  });

  it('counts after from skipChapters', () => {
    const files = [{ name: '1.txt', text: `Chương 1: Ngắn\n\n${words(50)}\n\nChương 2: Dài\n\n${words(600)}` }];
    const { chapters, skipped } = parseLocalFolder(files, { ...ON, skipChapters: 10 });
    expect(skipped[0].after).toBe(10);
    expect(chapters[0].index).toBe(11);
  });

  it('counts the parts of a split chapter in after', () => {
    const files = [{ name: '1.txt', text: `Chương 1: Dài\n\n${words(900)}\n\n${words(900)}\n\nChương 2: Lời tác giả\n\n${words(50)}\n\nChương 3: Ba\n\n${words(600)}` }];
    const { chapters, skipped } = parseLocalFolder(files, { ...ON, enableSplit: true, maxWords: 1000, minWords: 300 });
    expect(chapters.map(c => [c.index, c.title])).toEqual([[1, 'Chương 1: Dài (1/2)'], [2, 'Chương 1: Dài (2/2)'], [3, 'Chương 3: Ba']]);
    expect(skipped.map(c => c.after)).toEqual([2]);
  });

  it('sorts by name before numbering', () => {
    expectNoteLeftOut({ ...ON, localSortMode: 'name' }, [...WITH_NOTE].reverse());
  });

  it('works one file per chapter', () => {
    const files = [
      { name: '1.txt', text: `Mở đầu\n\n${words(600)}` },
      { name: '2.txt', text: `Lời tác giả\n\n${words(50)}` },
      { name: '3.txt', text: `Kết\n\n${words(600)}` },
    ];
    const { chapters, skipped } = parseLocalFolder(files, { ...ON, localSortMode: 'file', fileFirstLineTitle: true });
    expect(chapters.map(c => [c.index, c.title])).toEqual([[1, 'Mở đầu'], [2, 'Kết']]);
    expect(skipped[0].file_name).toBe('2.txt');
  });

  it('merges a short last part at 500 even when Min is lower', () => {
    const split = { enableSplit: true, maxWords: 1000, minWords: 300 };
    const files = oneFile(900, 900, 300);
    expect(parseLocalFolder(files, { ...ON, ...split }).chapters).toHaveLength(2);
    expect(parseLocalFolder(files, { ...OPTS, ...split }).chapters).toHaveLength(3);
    // Min 0 means "never merge" only while the switch is off.
    expect(parseLocalFolder(files, { ...ON, ...split, minWords: 0 }).chapters).toHaveLength(2);
    expect(parseLocalFolder(files, { ...OPTS, ...split, minWords: 0 }).chapters).toHaveLength(3);
  });

  it('never leaves out a part of a split chapter', () => {
    const opts = { ...ON, enableSplit: true, maxWords: 1000, minWords: 300 };
    for (const paragraphs of [[200, 900, 900], [900, 200, 900]]) {
      const { chapters, skipped } = parseLocalFolder(oneFile(...paragraphs), opts);
      expect(chapters).toHaveLength(3);
      expect(chapters.some(c => c.word_count < 500)).toBe(true);
      expect(skipped).toEqual([]);
    }
  });

  it('changes nothing with the switch off', () => {
    const chapters = parseLocalChapters(WITH_NOTE, OPTS);
    expect(chapters).toHaveLength(3);
    expect(parseLocalFolder(WITH_NOTE, OPTS)).toEqual({ chapters, skipped: [] });
  });
});

describe('applyChapterPrices', () => {
  const ch = (index: number, word_count: number): ParsedChapter => ({
    index, word_count, title: `Chương ${index}`, content: '', file_name: '',
  });

  it('leaves chapters untouched when nothing is priced', () => {
    const chapters = [ch(1, 2000)];
    expect(applyChapterPrices(chapters, { chapterPrice: 0, vipFromChapter: 51, vipMinWords: 1450 })).toBe(chapters);
  });

  it('keeps early and short chapters free', () => {
    const priced = applyChapterPrices([ch(1, 2000), ch(60, 1000), ch(61, 2000)], {
      chapterPrice: 5, vipFromChapter: 51, vipMinWords: 1450,
    });
    expect(priced.map(c => c.price)).toEqual([0, 0, 5]);
  });
});
