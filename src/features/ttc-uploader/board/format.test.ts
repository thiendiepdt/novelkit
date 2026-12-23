import { describe, it, expect } from 'vitest';
import type { TtcChapter } from '../types';
import { compareChapters } from '../utils/syncCompare';
import { boardStatus, comparisonText, describeChanges, describeStory, gapText, nextTurnText, pushedText, riskTexts, storyPage } from './format';
import type { StorySettings, StoryView } from './types';

const SETTINGS: StorySettings = {
  enableSplit: true,
  maxWords: 1700,
  minWords: 1000,
  roundUp: false,
  splitFromChapter: 1,
  skipChapters: 0,
  skipShortChapters: false,
  chapterPrice: 0,
  vipFromChapter: 51,
  vipMinWords: 1450,
  unlockTimer: '',
  initialBatch: 100,
  perTurn: 1,
  turnGapMinutes: 725,
  postWindows: '',
};

const story = (patch: Partial<StoryView> = {}): StoryView => ({
  id: 12,
  title: 'Truyện A',
  ttcBookId: 7,
  account: 'u',
  accountStatus: 'ok',
  status: 'running',
  settings: SETTINGS,
  nextTurnAt: null,
  lastBoardPostAt: null,
  ttcLastChapter: 0,
  originalsOnTtc: 0,
  originalsTotal: 0,
  partsTotal: 0,
  partsStale: false,
  partsSkipped: 0,
  lastError: null,
  failCount: 0,
  crowded: false,
  ...patch,
});

describe('comparisonText', () => {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  /** Chapters `from`–`to` of the server against 1–`ttc` on TTC, where `changed` have another title. */
  const compared = (from: number, to: number, ttc: number, changed: number[] = []) =>
    compareChapters(
      range(from, to).map((index) => ({ index, title: `Chương ${index}`, word_count: 1000 })),
      range(1, ttc).map((n) => ({ chapterNumber: n, title: changed.includes(n) ? 'Khác' : `Chương ${n}`, wordCount: 1000 }) as TtcChapter),
    );

  it.each<[string, Partial<StoryView>, ReturnType<typeof compared>, string]>([
    ['all there', {}, compared(1, 5, 5), 'TTC khớp hết với server.'],
    ['TTC has more', {}, compared(1, 5, 7), 'TTC khớp hết với server. TTC có thêm 2 chương không có trên server.'],
    ['some to come', {}, compared(1, 8, 5), 'Chương đã lên đều khớp, còn 3 chương chưa lên TTC. Server đăng tiếp từ chương 6.'],
    ['nothing posted yet', {}, compared(4, 8, 3), 'Cả 5 chương chưa lên TTC. Server đăng tiếp từ chương 4.'],
    ['to come, paused', { status: 'paused' }, compared(1, 8, 5), 'Chương đã lên đều khớp, còn 3 chương chưa lên TTC. Truyện đang “Tạm dừng” nên server chưa đăng tiếp.'],
    // The server stops at the last chapter both have: what is after it waits for its turn.
    ['changed', {}, compared(1, 8, 5, [3, 4]), '2 chương khác nhau, bắt đầu từ chương 3. Lần chạy tới, server ghi đè chương 3–5 trên TTC.'],
    ['only the last changed', {}, compared(1, 5, 5, [5]), '1 chương khác nhau, bắt đầu từ chương 5. Lần chạy tới, server ghi đè chương 5 trên TTC.'],
    ['changed, without a login', { accountStatus: 'needs_login' }, compared(1, 5, 5, [2]), '1 chương khác nhau, bắt đầu từ chương 2. Truyện đang “Cần đăng nhập lại” nên server chưa ghi đè.'],
    ['changed, all posted before', { status: 'caught_up' }, compared(1, 5, 5, [2]), '1 chương khác nhau, bắt đầu từ chương 2. Truyện đang “Hết chương” nên server chưa ghi đè.'],
  ])('%s', (_name, patch, analysis, text) => {
    expect(comparisonText(story(patch), analysis)).toBe(text);
  });
});

describe('boardStatus', () => {
  it.each<[StoryView['status'], string, string]>([
    ['running', 'Đang chạy', 'text-jade'],
    ['paused', 'Tạm dừng', 'text-text-secondary'],
    ['error', 'Lỗi', 'text-crimson'],
    ['caught_up', 'Hết chương', 'text-text-secondary'],
  ])('%s → %s', (status, text, color) => {
    const shown = boardStatus(story({ status }));
    expect(shown.text).toBe(text);
    expect(shown.className.split(' ')).toContain(color);
    // Whatever the story does, it waits for its account.
    const waiting = boardStatus(story({ status, accountStatus: 'needs_login' }));
    expect(waiting.text).toBe('Cần đăng nhập lại');
    expect(waiting.className.split(' ')).toContain('text-crimson');
  });
});

describe('nextTurnText', () => {
  const at = Date.UTC(2026, 11, 12, 13, 15);

  it('shows the hour and the day in Vietnam', () => {
    expect(nextTurnText(story({ nextTurnAt: at }), at - 1)).toBe('20:15 12/12');
    // 17:30 UTC is already the next day there.
    expect(nextTurnText(story({ nextTurnAt: Date.UTC(2026, 11, 31, 17, 30) }), at)).toBe('00:30 01/01');
  });

  it('says that the turn has come', () => {
    expect(nextTurnText(story({ nextTurnAt: at }), at)).toBe('Sắp đăng');
    expect(nextTurnText(story({ nextTurnAt: at }), at + 1)).toBe('Sắp đăng');
  });

  it.each<[string, Partial<StoryView>]>([
    ['paused', { status: 'paused' }],
    ['in error', { status: 'error' }],
    ['out of chapters', { status: 'caught_up' }],
    ['waiting for a login', { accountStatus: 'needs_login' }],
    ['without an hour yet', { nextTurnAt: null }],
  ])('has no turn to show for a story %s', (_name, patch) => {
    expect(nextTurnText(story({ nextTurnAt: at, ...patch }), at - 1)).toBe('—');
    expect(nextTurnText(story({ nextTurnAt: at, ...patch }), at + 1)).toBe('—');
  });
});

describe('describeStory', () => {
  const now = Date.UTC(2026, 11, 12, 12, 0);
  const next = now + 75 * 60_000;
  const at = (done: number, total: number, pace: Partial<StorySettings> = {}, patch: Partial<StoryView> = {}) =>
    describeStory(
      story({ originalsOnTtc: done, originalsTotal: total, nextTurnAt: next, settings: { ...SETTINGS, initialBatch: 0, ...pace }, ...patch }),
      now,
    );

  it.each<[string, string, string]>([
    ['one turn left', at(9, 10), 'Còn 1 chương gốc · khoảng 12 giờ nữa là hết · lượt kế: 20:15 12/12'],
    ['many turns', at(10, 40), 'Còn 30 chương gốc · khoảng 15 ngày nữa là hết · lượt kế: 20:15 12/12'],
    ['several chapters per turn, the last turn not full', at(10, 40, { perTurn: 4 }), 'Còn 30 chương gốc · khoảng 4 ngày nữa là hết · lượt kế: 20:15 12/12'],
    ['every 3 hours', at(10, 14, { turnGapMinutes: 180 }), 'Còn 4 chương gốc · khoảng 12 giờ nữa là hết · lượt kế: 20:15 12/12'],
    ['every 5 minutes', at(9, 10, { turnGapMinutes: 5 }), 'Còn 1 chương gốc · khoảng 5 phút nữa là hết · lượt kế: 20:15 12/12'],
    ['once a day, for its hours', at(10, 40, { postWindows: '19:00-22:00' }), 'Còn 30 chương gốc · khoảng 30 ngày nữa là hết · lượt kế: 20:15 12/12'],
    ['more turns than are looked at', at(0, 2000, { postWindows: '07:00-10:00,19:00-22:00' }), 'Còn 2000 chương gốc · khoảng 1019 ngày nữa là hết · lượt kế: 20:15 12/12'],
    ['pushed to its next hours', at(9, 10, {}, { crowded: true }), 'Còn 1 chương gốc · khoảng 12 giờ nữa là hết · lượt kế: 20:15 12/12 · khung giờ này không đủ chỗ, chờ khung sau'],
    ['chapters left out as too short take no turn', at(10, 40, {}, { partsSkipped: 8 }), 'Còn 30 chương gốc · khoảng 12 ngày nữa là hết · lượt kế: 20:15 12/12'],
    ['one chapter left of a story with many left out', at(39, 40, {}, { partsSkipped: 39 }), 'Còn 1 chương gốc · khoảng 12 giờ nữa là hết · lượt kế: 20:15 12/12'],
    ['in the first batch', at(20, 300, { initialBatch: 100 }), 'Đang đăng đợt đầu 100 chương gốc'],
    ['a first batch larger than the story', at(5, 30, { initialBatch: 100 }), 'Đang đăng đợt đầu 30 chương gốc'],
    ['after the first batch', at(100, 102, { initialBatch: 100 }, { nextTurnAt: null }), 'Còn 2 chương gốc · khoảng 1 ngày nữa là hết'],
    ['paused in the first batch: no promise', at(20, 300, { initialBatch: 100 }, { status: 'paused' }), 'Còn 280 chương gốc'],
    ['without a login', at(10, 40, {}, { accountStatus: 'needs_login' }), 'Còn 30 chương gốc'],
    ['all posted', at(52, 52, {}, { status: 'caught_up', lastBoardPostAt: now }), 'Đã đăng hết, chờ chương mới · gần nhất: 19:00 12/12'],
    ['nothing pushed yet', at(0, 0), 'Server chưa có chương nào'],
  ])('%s', (_name, text, expected) => {
    expect(text).toBe(expected);
  });
});

describe('storyPage', () => {
  it('uses the id on the server, not the one of TTC', () => {
    expect(storyPage(story())).toBe('https://ttc.vn-converter.org/truyen/12');
  });
});

describe('describeChanges', () => {
  it('names each field as the toolbar does, old value first', () => {
    expect(describeChanges(SETTINGS, { maxWords: 1500, perTurn: 2 })).toBe('Max 1700 → 1500 · Mỗi lượt 1 → 2');
  });

  it('tells the schedule in hours', () => {
    expect(describeChanges(SETTINGS, { turnGapMinutes: 180, postWindows: '07:00-10:00,19:00-22:00' })).toBe(
      'Cách nhau 12 giờ 5 phút → 3 giờ · Khung giờ cả ngày → 07:00–10:00, 19:00–22:00',
    );
    expect([5, 60, 65].map(gapText)).toEqual(['5 phút', '1 giờ', '1 giờ 5 phút']);
  });

  it('puts values that are no number in words', () => {
    expect(describeChanges({ ...SETTINGS, unlockTimer: '8h' }, { enableSplit: false, roundUp: true, unlockTimer: '' })).toBe(
      'Tự động chia bật → tắt · Round Up tắt → bật · Mở khóa 8 giờ → không',
    );
  });
});

describe('pushedText', () => {
  it('tells the new texts from all that the server has', () => {
    expect(pushedText({ sent: 3, total: 450 })).toBe('Đã đẩy 3 chương có nội dung mới, server đang giữ 450 chương gốc');
    expect(pushedText({ sent: 0, total: 450 })).toBe('Không có chương nào có nội dung mới, server đang giữ 450 chương gốc');
  });
});

describe('riskTexts', () => {
  const overwrite = { from: 2, to: 5, local: 'Chương 2: Mới', remote: 'Chương 2: Cũ' };

  it('says which chapters go and which are missing', () => {
    expect(riskTexts({ overwrite, shrink: { from: 10, to: 6 } })).toEqual([
      'Chương 2–5 trên TTC khác với folder và sẽ bị ghi đè',
      'Folder chỉ có 6 chương, server đang giữ 10',
    ]);
    expect(riskTexts({ overwrite: { ...overwrite, from: 5 }, shrink: null })).toEqual([
      'Chương 5 trên TTC khác với folder và sẽ bị ghi đè',
    ]);
  });

  it('is empty when nothing is lost', () => {
    expect(riskTexts({ overwrite: null, shrink: null })).toEqual([]);
  });
});
