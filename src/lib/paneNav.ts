/**
 * Alt+방향키로 옆 창 찾기 (윈도우 터미널의 moveFocus).
 *
 * 격자는 빈 칸 없이 창으로 덮여 있으므로(`rterm-core` 의 불변식) "옆" 은 **변을 맞댄** 창이다.
 * 맞댄 창이 여럿이면(오른쪽이 위아래로 나뉜 경우) 맞댄 길이가 가장 긴 창, 같으면 지금 창과
 * 시작 줄(칸)이 가장 가까운 창으로 간다.
 */

import type { NavDir, Pane } from '../state/types';

/** 두 구간 [a0, a1) · [b0, b1) 이 겹치는 길이. */
const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

export function neighborPane(panes: Pane[], fromId: string, dir: NavDir): Pane | null {
  const from = panes.find((p) => p.id === fromId);
  if (!from) return null;

  let best: Pane | null = null;
  let bestScore = 0;
  let bestDist = Infinity;

  for (const p of panes) {
    if (p.id === from.id) continue;
    const horizontal = dir === 'left' || dir === 'right';
    const touches =
      dir === 'right'
        ? p.c === from.c + from.cs
        : dir === 'left'
          ? p.c + p.cs === from.c
          : dir === 'down'
            ? p.r === from.r + from.rs
            : p.r + p.rs === from.r;
    if (!touches) continue;

    const score = horizontal
      ? overlap(p.r, p.r + p.rs, from.r, from.r + from.rs)
      : overlap(p.c, p.c + p.cs, from.c, from.c + from.cs);
    if (score <= 0) continue;

    const dist = horizontal ? Math.abs(p.r - from.r) : Math.abs(p.c - from.c);
    if (score > bestScore || (score === bestScore && dist < bestDist)) {
      best = p;
      bestScore = score;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * 그 창 안에서 키보드를 받을 자리에 포커스를 준다 — 터미널은 xterm 의 입력칸, 편집기는 그 본문.
 * 찾지 못하면(빈 블럭·이미지) 아무것도 하지 않는다. 고른 창 표시는 스토어의 `sel` 이 맡는다.
 */
export function focusPaneContent(paneId: string): void {
  const host = document.querySelector(`[data-pane="${CSS.escape(paneId)}"]`);
  const target = host?.querySelector<HTMLElement>(
    '.xterm-helper-textarea, textarea, [contenteditable="true"]',
  );
  target?.focus();
}
