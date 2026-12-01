import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DROP_IDLE_MS, createDropHint, pointInBox } from './fileDrop';

describe('pointInBox', () => {
  const box = { left: 10, top: 40, right: 210, bottom: 340 };

  it('안 · 가장자리는 안, 밖은 밖', () => {
    expect(pointInBox(box, 100, 100)).toBe(true);
    expect(pointInBox(box, 10, 40)).toBe(true);
    expect(pointInBox(box, 210, 340)).toBe(true);
    // 격자 위쪽(탭 줄 · 타이틀바) · 아래쪽(상태바) · 옆.
    expect(pointInBox(box, 100, 39)).toBe(false);
    expect(pointInBox(box, 100, 341)).toBe(false);
    expect(pointInBox(box, 9, 100)).toBe(false);
    expect(pointInBox(box, 211, 100)).toBe(false);
  });

  it('격자가 없으면 밖이다', () => {
    expect(pointInBox(null, 0, 0)).toBe(false);
    expect(pointInBox(undefined, 0, 0)).toBe(false);
  });
});

describe('createDropHint', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function make() {
    const shown: boolean[] = [];
    const hint = createDropHint((on) => shown.push(on));
    return { hint, shown };
  }

  it('격자 위에서 켜지고 · 격자 밖으로 나가면 곧바로 걷힌다 · 다시 들어오면 다시 켜진다', () => {
    const { hint, shown } = make();
    hint.over(true);
    hint.over(true);
    expect(shown).toEqual([true]);
    hint.over(false);
    expect(shown).toEqual([true, false]);
    hint.over(false);
    hint.over(true);
    expect(shown).toEqual([true, false, true]);
  });

  it('leave · drop · Esc 는 걷는다 — 이미 꺼져 있으면 아무것도 부르지 않는다', () => {
    const { hint, shown } = make();
    hint.end();
    expect(shown).toEqual([]);
    hint.over(true);
    hint.end();
    expect(shown).toEqual([true, false]);
  });

  it('over 가 이어지는 동안은 남고, 끊기면 걷힌다 — leave 를 놓쳐도 안내가 남지 않는다', () => {
    const { hint, shown } = make();
    hint.over(true);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(DROP_IDLE_MS / 2);
      hint.over(true); // 마우스가 멈춰 있어도 OS 는 over 를 줄곧 보낸다
    }
    expect(shown).toEqual([true]);

    vi.advanceTimersByTime(DROP_IDLE_MS - 1);
    expect(shown).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([true, false]);

    // 늦게 온 leave 는 아무 일도 하지 않는다.
    hint.end();
    expect(shown).toEqual([true, false]);
  });

  it('걷은 뒤에는 남은 타이머가 다시 켜거나 끄지 않는다', () => {
    const { hint, shown } = make();
    hint.over(true);
    hint.end();
    hint.dispose();
    vi.advanceTimersByTime(DROP_IDLE_MS * 3);
    expect(shown).toEqual([true, false]);
  });
});
