import { describe, expect, it } from 'vitest';
import { overflows, pageScroll, revealScroll, scrollEdges, type Span } from './tabScroll';

/** 100px 탭 `n` 개가 2px 틈으로 늘어선 줄. */
function row(n: number): Span[] {
  return Array.from({ length: n }, (_, i) => ({ left: i * 102, right: i * 102 + 100 }));
}
const W = 10 * 102 - 2; // 탭 10개의 내용 폭 = 1018

describe('넘침 판정', () => {
  it('다 들어가면 화살표가 없다 — 1px 반올림 오차는 넘침이 아니다', () => {
    expect(overflows({ scrollLeft: 0, clientWidth: 500, scrollWidth: 500 })).toBe(false);
    expect(overflows({ scrollLeft: 0, clientWidth: 500, scrollWidth: 501 })).toBe(false);
    expect(overflows({ scrollLeft: 0, clientWidth: 500, scrollWidth: 520 })).toBe(true);
  });

  it('맨 앞에서는 ‹ 를, 맨 끝에서는 › 를 쓸 수 없다', () => {
    expect(scrollEdges({ scrollLeft: 0, clientWidth: 400, scrollWidth: W })).toEqual({ left: false, right: true });
    expect(scrollEdges({ scrollLeft: 200, clientWidth: 400, scrollWidth: W })).toEqual({ left: true, right: true });
    expect(scrollEdges({ scrollLeft: W - 400, clientWidth: 400, scrollWidth: W })).toEqual({
      left: true,
      right: false,
    });
  });
});

describe('› · ‹ 로 넘기기', () => {
  it('› 는 오른쪽에서 잘린 탭을 왼쪽 끝에 세운다', () => {
    // 400px 줄에는 탭 0~2 가 다 보이고 탭 3(306~406)이 잘린다.
    expect(pageScroll(row(10), { scrollLeft: 0, clientWidth: 400, scrollWidth: W }, 1)).toBe(306);
  });

  it('› 를 거듭 누르면 끝에서 멈춘다', () => {
    const box = { scrollLeft: 0, clientWidth: 400, scrollWidth: W };
    box.scrollLeft = pageScroll(row(10), box, 1);
    box.scrollLeft = pageScroll(row(10), box, 1);
    box.scrollLeft = pageScroll(row(10), box, 1);
    expect(box.scrollLeft).toBe(W - 400);
    expect(pageScroll(row(10), box, 1)).toBe(W - 400);
  });

  it('‹ 는 왼쪽에서 잘린 탭을 오른쪽 끝에 세운다', () => {
    // 스크롤 350 — 탭 3(306~406)이 왼쪽에서 잘려 있다.
    expect(pageScroll(row(10), { scrollLeft: 350, clientWidth: 400, scrollWidth: W }, -1)).toBe(6);
    // 끝까지 가면 0 에서 멈춘다.
    expect(pageScroll(row(10), { scrollLeft: 6, clientWidth: 400, scrollWidth: W }, -1)).toBe(0);
  });

  it('탭 하나가 줄보다 넓어도 제자리에 머물지 않는다', () => {
    const wide = [{ left: 0, right: 900 }];
    expect(pageScroll(wide, { scrollLeft: 0, clientWidth: 300, scrollWidth: 900 }, 1)).toBe(300);
    expect(pageScroll(wide, { scrollLeft: 600, clientWidth: 300, scrollWidth: 900 }, -1)).toBe(300);
  });
});

describe('고른 탭 보이기', () => {
  it('이미 보이면 그대로 둔다', () => {
    expect(revealScroll({ left: 102, right: 202 }, { scrollLeft: 0, clientWidth: 400, scrollWidth: W })).toBe(0);
  });

  it('오른쪽에 가려져 있으면 오른쪽 끝에, 왼쪽에 가려져 있으면 왼쪽 끝에', () => {
    const box = { scrollLeft: 0, clientWidth: 400, scrollWidth: W };
    expect(revealScroll({ left: 918, right: 1018 }, box)).toBe(618);
    expect(revealScroll({ left: 102, right: 202 }, { ...box, scrollLeft: 500 })).toBe(102);
  });
});
