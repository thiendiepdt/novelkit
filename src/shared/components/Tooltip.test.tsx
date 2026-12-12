import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from './Tooltip';

/** jsdom has no layout: every element is measured as `box`. */
async function shiftFor(box: { left: number; right: number }) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ ...box, top: 0, bottom: 0, width: 0, height: 0 } as DOMRect);
  render(
    <Tooltip content="Mọi truyện theo trạng thái" delay={0}>
      <button>Tất cả</button>
    </Tooltip>,
  );
  fireEvent.mouseEnter(screen.getByRole('button').parentElement!);
  return (await screen.findByRole('tooltip')).style.marginLeft;
}

describe('Tooltip near the side of the window', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is pushed back in from the left', async () => {
    expect(await shiftFor({ left: -52, right: 200 })).toBe('60px');
  });

  it('is pushed back in from the right', async () => {
    expect(await shiftFor({ left: 900, right: window.innerWidth + 30 })).toBe('-38px');
  });

  it('stays centred when there is room', async () => {
    expect(await shiftFor({ left: 300, right: 500 })).toBe('0px');
  });
});
