import { describe, expect, it } from 'vitest';
import { checkedWindows, nextOpening, ownTurnAt, parseWindows, suggestWindow, upcomingTurns } from './schedule';

/** Vietnam time on a day of December 2026. */
const vn = (day: number, time: string) => Date.parse(`2026-12-${String(day).padStart(2, '0')}T${time}:00+07:00`);
const windows = (text: string) => parseWindows(text)!;
const TWICE = windows('07:00-10:00,19:00-22:00');

describe('nextOpening', () => {
  it.each<[string, string, number, number]>([
    ['the whole day', '', vn(12, '03:17'), vn(12, '03:17')],
    ['in a window', '07:00-10:00', vn(12, '08:15'), vn(12, '08:15')],
    ['as it opens', '07:00-10:00', vn(12, '07:00'), vn(12, '07:00')],
    ['as it closes', '07:00-10:00,19:00-22:00', vn(12, '10:00'), vn(12, '19:00')],
    ['after the last of the day', '07:00-10:00,19:00-22:00', vn(12, '22:30'), vn(13, '07:00')],
    ['after midnight, in a window of the evening before', '22:00-01:00', vn(13, '00:30'), vn(13, '00:30')],
    ['past such a window', '22:00-01:00', vn(13, '01:00'), vn(13, '22:00')],
  ])('%s', (_name, text, at, expected) => {
    expect(nextOpening(windows(text), at)).toBe(expected);
  });
});

describe('turns', () => {
  it('come a gap after the last post, once a window is open', () => {
    expect(ownTurnAt({ turnGapMinutes: 725, windows: [] }, vn(12, '17:36'), 0)).toBe(vn(13, '05:41'));
    expect(ownTurnAt({ turnGapMinutes: 725, windows: TWICE }, vn(12, '17:36'), 0)).toBe(vn(13, '07:00'));
  });

  it('come twice a day in two windows 12 hours apart, and miss one about every 18 days', () => {
    const turns = upcomingTurns({ turnGapMinutes: 725, windows: TWICE }, null, vn(1, '06:00'), 40);
    expect(turns.slice(0, 4)).toEqual([vn(1, '07:00'), vn(1, '19:05'), vn(2, '07:10'), vn(2, '19:15')]);
    const late = turns.slice(1).filter((at, i) => at - turns[i] > 725 * 60_000);
    expect(late).toHaveLength(1);
    expect(turns.indexOf(late[0]) / 2).toBeCloseTo(18, 0);
  });

  it('start now when the last post is long ago', () => {
    expect(upcomingTurns({ turnGapMinutes: 60, windows: [] }, vn(1, '00:00'), vn(12, '09:00'), 2)).toEqual([vn(12, '09:00'), vn(12, '10:00')]);
  });
});

describe('checkedWindows', () => {
  it('gives the text as the server keeps it', () => {
    expect(checkedWindows('19:00-22:00,07:00-10:00')).toBe('07:00-10:00,19:00-22:00');
    expect(checkedWindows('')).toBe('');
  });

  it.each(['-', '07:00-', '07:00-07:00', '07:00-07:29', '07:00-10:00,-12:00'])('refuses "%s"', (text) => {
    expect(checkedWindows(text)).toBeNull();
  });
});

describe('suggestWindow', () => {
  it('offers the evening, then 12 hours after it, and never the same hours twice', () => {
    let text = suggestWindow('');
    expect(text).toBe('19:00-22:00');
    const all = [text];
    while (all.length < 4) {
      all.push(suggestWindow(text));
      text += `,${all.at(-1)}`;
    }
    expect(all[1]).toBe('07:00-10:00');
    expect(new Set(all).size).toBe(4);
    expect(checkedWindows(text)).not.toBeNull();
  });
});
