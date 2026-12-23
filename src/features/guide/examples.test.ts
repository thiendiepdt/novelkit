import { describe, expect, it } from 'vitest';
import { describeStory } from '@/features/ttc-uploader/board/format';
import { formatWindows, parseWindows, upcomingTurns } from '@/features/ttc-uploader/board/schedule';
import type { StorySettings, StoryView } from '@/features/ttc-uploader/board/types';
import { ABANDON_DAYS as APP_ABANDON_DAYS, DEFAULT_REUP_FROM_DAYS } from '@/features/ttc-uploader/utils/abandon';
import { applyChapterPrices, parseLocalChapters } from '@/features/ttc-uploader/utils/localChapters';
import { boardPace } from './boardPace';
import { ABANDON_DAYS, MAX_WORDS, MIN_WORDS, REUP_FROM_DAYS, SCHEDULE_EXAMPLE, SORT_EXAMPLES, SPLIT_EXAMPLES, VIP_EXAMPLE } from './examples';

describe('the numbers of the pictures are what the app does', () => {
  it.each(SPLIT_EXAMPLES)('cuts a chapter of $total words into $parts', ({ total, parts }) => {
    const paragraph = Array(100).fill('chữ').join(' ');
    const text = ['Chương 1: Tên', ...Array(total / 100).fill(paragraph)].join('\n\n');
    const chapters = parseLocalChapters([{ name: '1.txt', text }], {
      enableSplit: true, maxWords: MAX_WORDS, minWords: MIN_WORDS, roundUp: false, splitFromChapter: 1,
      localSortMode: 'name', fileFirstLineTitle: false, skipChapters: 0, skipShortChapters: false,
    });
    // The title counts for a few words.
    expect(chapters.map((c) => Math.floor(c.word_count / 100) * 100)).toEqual(parts);
    expect(chapters.map((c) => c.title)).toEqual(parts.map((_, i) => `Chương 1: Tên (${i + 1}/${parts.length})`));
  });

  it.each(SORT_EXAMPLES)('sorts: $title', ({ files, byName, byFile }) => {
    // The order in which the app reads a folder: the first number of each file name.
    const numbers = files.map((f) => Number(/\d+/.exec(f.name)![0]));
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    const read = (localSortMode: 'name' | 'file') =>
      parseLocalChapters(files.map((f) => ({ name: f.name, text: `${f.chapter}\n\nNội dung.` })), {
        enableSplit: false, maxWords: MAX_WORDS, minWords: MIN_WORDS, roundUp: false, splitFromChapter: 1,
        localSortMode, fileFirstLineTitle: false, skipChapters: 0, skipShortChapters: false,
      }).map((c) => c.title);
    expect(read('name')).toEqual(byName);
    expect(read('file')).toEqual(byFile);
  });

  it('prices the same chapters', () => {
    const chapters = VIP_EXAMPLE.chapters.map(({ index, words }) => ({ index, title: '', content: '', word_count: words, file_name: '' }));
    const priced = applyChapterPrices(chapters, { chapterPrice: VIP_EXAMPLE.price, vipFromChapter: VIP_EXAMPLE.from, vipMinWords: VIP_EXAMPLE.minWords });
    expect(priced.map((c) => c.price === VIP_EXAMPLE.price)).toEqual(VIP_EXAMPLE.chapters.map((c) => c.vip));
  });

  it('posts twice a day within two windows', () => {
    const { gapMinutes, windows, days } = SCHEDULE_EXAMPLE;
    const text = formatWindows(windows.map(({ from, to }) => ({ from: from * 60, to: to * 60 })));
    const midnight = Date.parse('2026-12-12T00:00:00+07:00');
    const turns = upcomingTurns({ turnGapMinutes: gapMinutes, windows: parseWindows(text)! }, null, midnight, days.flat().length);
    expect(turns.map((at) => new Date(at + 7 * 3_600_000).toISOString().slice(0, 16))).toEqual(
      days.flatMap((times, i) => times.map((time) => `2026-12-${12 + i}T${time}`)),
    );
  });

  it('knows when a story is abandoned', () => {
    expect([ABANDON_DAYS, REUP_FROM_DAYS]).toEqual([APP_ABANDON_DAYS, DEFAULT_REUP_FROM_DAYS]);
  });
});

describe('boardPace', () => {
  it('posts the first batch at once, then every 12 hours', () => {
    expect(boardPace(10, 5, 2)).toEqual({
      first: 5,
      turns: 3,
      days: 1.5,
      posts: [{ hours: 0, from: 1, to: 5 }, { hours: 12, from: 6, to: 7 }, { hours: 24, from: 8, to: 9 }, { hours: 36, from: 10, to: 10 }],
    });
  });

  it('starts with a turn right away when there is no first batch', () => {
    expect(boardPace(3, 0, 1).posts).toEqual([{ hours: 0, from: 1, to: 1 }, { hours: 12, from: 2, to: 2 }, { hours: 24, from: 3, to: 3 }]);
  });

  it('has nothing left when the first batch is the whole story', () => {
    expect(boardPace(80, 100, 1)).toEqual({ first: 80, turns: 0, days: 0, posts: [{ hours: 0, from: 1, to: 80 }] });
  });

  it('agrees with what the app says of a story on the server', () => {
    const pace = boardPace(300, 100, 4);
    const story = {
      status: 'running', accountStatus: 'ok', originalsOnTtc: pace.first, originalsTotal: 300, partsSkipped: 0, nextTurnAt: null, lastBoardPostAt: null,
      settings: { initialBatch: 100, perTurn: 4, turnGapMinutes: 725, postWindows: '' } as StorySettings,
    } as StoryView;
    expect(describeStory(story, 0)).toContain(`khoảng ${pace.days} ngày`);
  });
});
