import { describe, expect, it, vi } from 'vitest';
import { BACKGROUND_POLL_MS, POLL_MS, type RevenueEngine, type RevenueSnapshot } from './revenueEngine';
import { RevenueEngines } from './revenueEngines';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

function makeWorld() {
  const made: { account: string; start: () => void; stop: () => void; setPace: (ms: number) => void; emit: (hoa: number) => void }[] = [];
  const engines = new RevenueEngines((account) => {
    let listener = () => {};
    let snapshot = { account, today: { hoa: 0 } } as RevenueSnapshot;
    const engine = {
      account,
      start: vi.fn(),
      stop: vi.fn(),
      setPace: vi.fn(),
      subscribe: (l: () => void) => {
        listener = l;
        return () => (listener = () => {});
      },
      getSnapshot: () => snapshot,
      emit: (hoa: number) => {
        snapshot = { ...snapshot, today: { ...snapshot.today, hoa } };
        listener();
      },
    };
    made.push(engine);
    return engine as unknown as RevenueEngine;
  });
  const of = (account: string) => made.filter((e) => e.account === account);
  return { engines, made, of };
}
const info = (username: string, displayName = '') => ({ username, displayName });

describe('RevenueEngines', () => {
  it('reads every account, the active one more often', () => {
    const { engines, made, of } = makeWorld();
    engines.setAccounts([info('a', 'Tên A'), info('b'), info('')], 'b');
    expect(made.map((e) => e.account)).toEqual(['a', 'b']);
    for (const e of made) expect(e.start).toHaveBeenCalledTimes(1);
    expect(of('a')[0].setPace).toHaveBeenLastCalledWith(BACKGROUND_POLL_MS);
    expect(of('b')[0].setPace).toHaveBeenLastCalledWith(POLL_MS);
    expect(engines.getSnapshot()).toMatchObject({ active: 'b', accounts: [{ name: 'Tên A' }, { name: 'b' }] });
  });

  it('keeps the engines when another account becomes the active one', () => {
    const { engines, made, of } = makeWorld();
    engines.setAccounts([info('a'), info('b')], 'a');
    engines.setAccounts([info('a'), info('b')], 'b');
    expect(made).toHaveLength(2);
    expect(of('a')[0].stop).not.toHaveBeenCalled();
    expect(of('a')[0].setPace).toHaveBeenLastCalledWith(BACKGROUND_POLL_MS);
    expect(of('b')[0].setPace).toHaveBeenLastCalledWith(POLL_MS);
  });

  it('stops an account that was logged out, and all of them in the end', () => {
    const { engines, of } = makeWorld();
    engines.setAccounts([info('a'), info('b')], 'a');
    engines.setAccounts([info('a')], 'a');
    expect(of('b')[0].stop).toHaveBeenCalledTimes(1);
    expect(engines.getSnapshot().accounts).toHaveLength(1);
    engines.stop();
    expect(of('a')[0].stop).toHaveBeenCalledTimes(1);
    expect(engines.getSnapshot()).toEqual({ active: null, accounts: [], engines: [] });
  });

  it('tells its listeners what any account has, and keeps the array of engines as it is', () => {
    const { engines, of } = makeWorld();
    engines.setAccounts([info('a'), info('b')], 'a');
    const before = engines.getSnapshot();
    const listener = vi.fn();
    engines.subscribe(listener);
    of('b')[0].emit(90);
    expect(listener).toHaveBeenCalledTimes(1);
    const after = engines.getSnapshot();
    expect(after.accounts[1].snapshot.today.hoa).toBe(90);
    expect(after).not.toBe(before);
    expect(after.engines).toBe(before.engines);
  });
});
