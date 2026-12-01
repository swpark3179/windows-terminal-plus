/**
 * 넘치는 세션 탭 줄의 가로 스크롤 계산.
 *
 * 탭이 줄에 다 들어가지 않으면 양쪽에 `‹` `›` 가 나오고, 누르면 가려진 탭이 보이도록 한 쪽 분량을
 * 넘긴다. 넘길 자리는 **탭 경계**에 맞춘다 — 가장자리에서 반쯤 잘려 있던 탭이 반대쪽 끝에 통째로
 * 서도록. 그래야 한 번 누를 때마다 처음 보는 탭이 온전한 모습으로 나온다.
 *
 * 좌표는 모두 줄 내용 기준(스크롤 0 일 때의 왼쪽 끝이 0)이다. DOM 을 읽는 일은 호출부가 한다.
 */

/** 탭 하나가 줄 내용에서 차지하는 가로 구간. */
export interface Span {
  left: number;
  right: number;
}

/** 줄의 스크롤 상태. `HTMLElement` 의 같은 이름 속성을 그대로 넘기면 된다. */
export interface ScrollBox {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
}

/** 소수점 픽셀 · 확대 배율의 반올림 오차로 "1px 넘친다" 고 보지 않도록. */
const SLACK = 1;

/** 더 넘길 수 있는 쪽. 둘 다 `false` 면 탭이 모두 보이는 것이다. */
export function scrollEdges(box: ScrollBox): { left: boolean; right: boolean } {
  return {
    left: box.scrollLeft > SLACK,
    right: box.scrollLeft + box.clientWidth < box.scrollWidth - SLACK,
  };
}

/** 줄에 다 들어가지 않는가 — 화살표를 보일지. */
export function overflows(box: ScrollBox): boolean {
  return box.scrollWidth > box.clientWidth + SLACK;
}

function clamp(x: number, box: ScrollBox): number {
  const max = Math.max(0, box.scrollWidth - box.clientWidth);
  return Math.min(max, Math.max(0, Math.round(x)));
}

/**
 * 그 탭이 통째로 보이게 하는 스크롤 위치. 이미 다 보이면 그대로 둔다.
 *
 * 고른 탭이 가려지지 않게 할 때 쓴다 — 새 세션은 맨 끝에 붙고 곧바로 골라진다.
 */
export function revealScroll(tab: Span, box: ScrollBox): number {
  const viewRight = box.scrollLeft + box.clientWidth;
  if (tab.left < box.scrollLeft) return clamp(tab.left, box);
  if (tab.right > viewRight) return clamp(tab.right - box.clientWidth, box);
  return box.scrollLeft;
}

/**
 * `‹`(-1) · `›`(+1) 를 눌렀을 때 갈 스크롤 위치.
 *
 * - `›`: 오른쪽 끝에서 잘렸거나 가려진 첫 탭을 왼쪽 끝으로.
 * - `‹`: 왼쪽 끝에서 잘렸거나 가려진 마지막 탭을 오른쪽 끝으로.
 *
 * 탭 하나가 줄보다 넓은 것처럼 경계로는 나아가지 못할 때는 한 화면만큼 넘긴다.
 */
export function pageScroll(tabs: Span[], box: ScrollBox, dir: -1 | 1): number {
  const viewLeft = box.scrollLeft;
  const viewRight = viewLeft + box.clientWidth;

  if (dir > 0) {
    const cut = tabs.find((t) => t.right > viewRight + SLACK);
    const target = cut ? cut.left : viewLeft + box.clientWidth;
    return clamp(target > viewLeft + SLACK ? target : viewLeft + box.clientWidth, box);
  }

  const cut = [...tabs].reverse().find((t) => t.left < viewLeft - SLACK);
  const target = cut ? cut.right - box.clientWidth : viewLeft - box.clientWidth;
  return clamp(target < viewLeft - SLACK ? target : viewLeft - box.clientWidth, box);
}
