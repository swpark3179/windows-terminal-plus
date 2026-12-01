import { describe, expect, it } from 'vitest';
import type { Pane } from '../state/types';
import { neighborPane } from './paneNav';

const pane = (id: string, r: number, c: number, rs = 1, cs = 1): Pane => ({
  id,
  kind: 'term',
  title: id,
  r,
  c,
  rs,
  cs,
  zoom: 14,
  alive: true,
  dirty: false,
});

/**
 * ┌───┬───┐
 * │   │ b │
 * │ a ├───┤
 * │   │ c │
 * ├───┴───┤
 * │   d   │
 * └───────┘
 */
const LAYOUT = [pane('a', 1, 1, 2, 1), pane('b', 1, 2), pane('c', 2, 2), pane('d', 3, 1, 1, 2)];

const go = (from: string, dir: Parameters<typeof neighborPane>[2]) =>
  neighborPane(LAYOUT, from, dir)?.id ?? null;

describe('옆 창 찾기', () => {
  it('변을 맞댄 창으로 간다', () => {
    expect(go('b', 'down')).toBe('c');
    expect(go('c', 'up')).toBe('b');
    expect(go('b', 'left')).toBe('a');
    expect(go('c', 'left')).toBe('a');
    expect(go('c', 'down')).toBe('d');
    expect(go('a', 'down')).toBe('d');
  });

  it('맞댄 창이 여럿이면 길게 맞댄 쪽, 같으면 시작이 가까운 쪽', () => {
    // a 의 오른쪽에는 b·c 가 한 줄씩 맞닿아 있다 — 같은 줄에서 시작하는 b.
    expect(go('a', 'right')).toBe('b');
    // d 의 위에는 a·c 가 한 칸씩 — 같은 칸에서 시작하는 a.
    expect(go('d', 'up')).toBe('a');
  });

  it('끝이면 아무 데도 가지 않는다', () => {
    expect(go('a', 'left')).toBeNull();
    expect(go('b', 'up')).toBeNull();
    expect(go('d', 'down')).toBeNull();
    expect(go('없음', 'left')).toBeNull();
  });
});
