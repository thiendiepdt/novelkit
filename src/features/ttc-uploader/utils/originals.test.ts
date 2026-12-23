import { describe, it, expect } from 'vitest';
import type { ChapterFile } from '@/features/chapter-splitter/utils/splitter';
import { formatText } from '@/features/text-formatter/utils/formatter';
import { parseLocalChapters, type LocalParseOptions } from './localChapters';
import { readManifest, readOriginals, type ReadOptions } from './originals';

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

const body = (w: string, paragraphs: number) =>
  Array.from({ length: paragraphs }, () => Array(10).fill(w).join(' ')).join('\n\n');

const ORDERED: ChapterFile[] = [
  { name: '1.txt', text: `Chương 1: Một\n\n${body('một', 4)}\n\nChương 2: Hai\n\n${body('hai', 3)}` },
  { name: '2.txt', text: `Chương 3: Ba\n\n${body('ba', 5)}` },
];
const REVERSED: ChapterFile[] = [
  { name: '1.txt', text: `Chương 3: Ba\n\n${body('ba', 5)}\n\nChương 2: Hai\n\n${body('hai', 3)}` },
  { name: '2.txt', text: `Chương 1: Một\n\n${body('một', 4)}` },
];
const DUPLICATED: ChapterFile[] = [
  { name: '1.txt', text: `Chương 1\n\n${body('một', 4)}\n\nChương 1\n\n${body('hai', 6)}\n\nChương 2\n\n${body('ba', 2)}` },
];
const CRLF_INDENTED: ChapterFile[] = [
  {
    name: '1.txt',
    text: ['Chương 2: Hai', ...body('hai', 4).split('\n\n').map(l => '    ' + l), 'Chương 1: Một', ...body('một', 3).split('\n\n').map(l => '    ' + l)].join('\r\n'),
  },
];
const FILE_TITLED: ChapterFile[] = [
  { name: 'b.txt', text: `02 Hai\n\n${body('hai', 5)}` },
  { name: 'a.txt', text: `01 Một\n\n${body('một', 4)}` },
];


/**
 * Files indented the way Chinese novels are, with a blank that `formatText` strips only at the very
 * start of the text it is given: in the first and the later paragraphs of a chapter, alone on the
 * first, a middle and the last line of one, and after the last word. Every file holds one chapter
 * and starts with its title, so both ways of reading a folder give the same chapters.
 */
const indentedBy = (blank: string): ChapterFile[] => [
  {
    name: '1.txt',
    text: [`${blank}Chương 1: Một`, `${blank}Đoạn một.`, `${blank}Đoạn hai.`, blank, `Đoạn ba.${blank}`, blank].join('\r\n'),
  },
  { name: '2.txt', text: ['Chương 2: Hai', blank, `${blank}Đoạn một.`, `${blank}${blank}Đoạn hai.${blank}`].join('\n\n') },
  { name: '3.txt', text: `Chương 3: Chỉ có tiêu đề\n${blank}\n` },
  { name: '4.txt', text: `Chương 4: Không thụt\n\nĐoạn một.\n\n${blank}Đoạn hai.` },
];
const WIDE = '\u3000\u3000';
const NBSP = '\u00a0\u00a0';

const FOLDERS: [string, ChapterFile[]][] = [
  ['ordered', ORDERED],
  ['reversed', REVERSED],
  ['duplicated numbers', DUPLICATED],
  ['CRLF and indented', CRLF_INDENTED],
  ['file titled', FILE_TITLED],
  ['indented with U+3000', indentedBy(WIDE)],
  ['indented with NBSP', indentedBy(NBSP)],
];
const READS: ReadOptions[] = [
  { localSortMode: 'name', fileFirstLineTitle: false },
  { localSortMode: 'name', fileFirstLineTitle: true },
  { localSortMode: 'file', fileFirstLineTitle: false },
  { localSortMode: 'file', fileFirstLineTitle: true },
];

describe('readOriginals', () => {
  it('numbers originals by their position before sorting by name', () => {
    const files = [
      { name: '2.txt', text: 'Chương 2: Hai\n\nNội dung hai' },
      { name: '1.txt', text: 'Chương 1: Một\n\nNội dung một' },
    ];
    const { originals } = readOriginals(files, { localSortMode: 'name', fileFirstLineTitle: false });
    expect(originals.map(o => [o.splitOrdinal, o.title])).toEqual([
      [2, 'Chương 1: Một'],
      [1, 'Chương 2: Hai'],
    ]);
  });

  it('reads files as chapters only when sorting by file with first-line titles', () => {
    for (const read of READS) {
      const expected = read.localSortMode === 'file' && read.fileFirstLineTitle ? 'files' : 'headings';
      expect(readOriginals(ORDERED, read).sourceMode).toBe(expected);
    }
  });

  for (const [name, files] of FOLDERS) {
    for (const read of READS) {
      const label = `${name} / ${read.localSortMode} / firstLine ${read.fileFirstLineTitle}`;

      it(`matches parseLocalChapters titles with splitting off: ${label}`, () => {
        const titles = parseLocalChapters(files, { ...OPTS, ...read }).map(c => c.title);
        expect(titles).toEqual(readOriginals(files, read).originals.map(o => o.title));
      });

      it(`matches parseLocalChapters titles with splitting on, parts merged: ${label}`, () => {
        const parts = parseLocalChapters(files, { ...OPTS, ...read, enableSplit: true, maxWords: 20, minWords: 0 });
        const merged: string[] = [];
        for (const { title } of parts) {
          // A part "(i/n)" with i > 1 continues the chapter before it; anything else starts a chapter.
          const suffix = / \((\d+)\/\d+\)$/.exec(title);
          if (!suffix || suffix[1] === '1') merged.push(title.replace(/ \(\d+\/\d+\)$/, ''));
        }
        expect(merged).toEqual(readOriginals(files, read).originals.map(o => o.title));
      });

      it(`gives contents that the server takes, formatted already: ${label}`, () => {
        for (const { content } of readOriginals(files, read).originals) {
          expect(formatText(content).text).toBe(content);
        }
      });

      it(`leaves out nothing but the blanks a chapter starts with: ${label}`, () => {
        const { sourceMode, originals } = readOriginals(files, read);
        const whole = parseLocalChapters(files, { ...OPTS, ...read });
        // With headings, a chapter that has only a title is uploaded with that title as its text.
        const text = (o: { title: string; content: string }) => o.content || (sourceMode === 'headings' ? o.title : '');
        expect(originals.map(text)).toEqual(whole.map(c => c.content.trimStart()));
      });
    }
  }

  it.each([['U+3000', WIDE], ['NBSP', NBSP]])('strips %s only from the first paragraph of a chapter', (_name, blank) => {
    for (const read of READS) {
      expect(readOriginals(indentedBy(blank), read).originals.map(o => o.content)).toEqual([
        `Đoạn một.\n\n${blank}Đoạn hai.\n\nĐoạn ba.`,
        `Đoạn một.\n\n${blank}${blank}Đoạn hai.`,
        '',
        `Đoạn một.\n\n${blank}Đoạn hai.`,
      ]);
    }
  });
});

describe('readManifest digest', () => {
  const read = READS[0];

  it('is stable for the same folder', () => {
    expect(readManifest(ORDERED, read).digest).toBe(readManifest(ORDERED, read).digest);
  });

  it('changes when one character, the order, or the source mode changes', () => {
    const base = readManifest(ORDERED, read).digest;
    const edited = ORDERED.map((f, i) => (i === 1 ? { ...f, text: f.text.replace('ba', 'bà') } : f));
    expect(readManifest(edited, read).digest).not.toBe(base);
    expect(readManifest(REVERSED, read).digest).not.toBe(base);
    expect(readManifest(FILE_TITLED, { localSortMode: 'file', fileFirstLineTitle: true }).digest)
      .not.toBe(readManifest(FILE_TITLED, { localSortMode: 'file', fileFirstLineTitle: false }).digest);
  });

  it('tells a moved title/content boundary apart', () => {
    const a = readManifest([{ name: 'a.txt', text: '01 ab\n\nc' }], { localSortMode: 'file', fileFirstLineTitle: true });
    const b = readManifest([{ name: 'a.txt', text: '01 a\n\nbc' }], { localSortMode: 'file', fileFirstLineTitle: true });
    expect(a.digest).not.toBe(b.digest);
  });
});
