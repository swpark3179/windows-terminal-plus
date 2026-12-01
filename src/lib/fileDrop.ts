/**
 * OS 에서 파일을 끌어오는 동안의 "여기에 놓아 파일 열기" 안내를 언제 걷을지.
 *
 * 안내는 네이티브 끌기 이벤트(`enter` · `over` · `leave` · `drop`)를 따라 켜고 끈다. 예전에는
 * `over` 면 켜고 `leave`·`drop` 에서만 껐는데, 그러면 안내가 남는 경우가 있었다.
 *
 * - **창 격자 밖으로 나갔을 때** — 탭 줄 · 타이틀바 · 상태바도 같은 웹뷰라 `leave` 가 오지 않는다.
 *   터미널 위에서 슬쩍 끌어 왔다가 위쪽으로 빠져나가면 안내가 터미널을 덮은 채로 남았다.
 *   이제 `over` 의 위치가 창 격자(`.stage`) 밖이면 곧바로 걷는다.
 * - **`Esc` 로 끌기를 그만두거나 창 밖으로 재빨리 빠져나갔을 때** — 원래는 OS 가 `leave` 를 보내
 *   준다. 그래도 그것을 놓치면 안내가 영영 남으므로, 끌기가 웹뷰 위에 있는 동안 OS 가 줄곧 보내는
 *   `over`(마우스가 멈춰 있어도 짧은 간격으로 온다)가 `DROP_IDLE_MS` 동안 끊기면 끝난 것으로 본다.
 *   웹뷰가 키를 받고 있으면 `Esc` 도 곧바로 걷는다.
 *
 * 놓기 자체는 이 판정과 무관하다 — 안내가 걷힌 자리(탭 줄 등)에 놓아도 예전처럼 빈 블럭에 열린다.
 */

/** 마지막 `over` 뒤로 이만큼 아무것도 오지 않으면 끌기가 끝난 것으로 본다. */
export const DROP_IDLE_MS = 600;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 점이 상자 안에 있는지 — 가장자리는 안으로 친다. 상자가 없으면(격자가 아직 없다) 밖이다. */
export function pointInBox(box: Box | null | undefined, x: number, y: number): boolean {
  if (!box) return false;
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

export interface DropHint {
  /** `enter` · `over` — 커서가 지금 창 격자 위에 있는지와 함께. */
  over(inside: boolean): void;
  /** `leave` · `drop` · `Esc` — 끌기가 끝났거나 그만두었다. */
  end(): void;
  /** 기다리던 타이머를 걷는다 (앱이 내려갈 때). */
  dispose(): void;
}

/** 안내를 켜고 끄는 판정기. `show` 는 켜짐/꺼짐이 실제로 바뀔 때만 불린다. */
export function createDropHint(show: (on: boolean) => void, idleMs = DROP_IDLE_MS): DropHint {
  let on = false;
  let idle: ReturnType<typeof setTimeout> | null = null;

  const stopIdle = () => {
    if (idle !== null) clearTimeout(idle);
    idle = null;
  };
  const set = (next: boolean) => {
    if (next === on) return;
    on = next;
    show(next);
  };

  return {
    over(inside) {
      stopIdle();
      set(inside);
      // 격자 밖이어도 끌기는 아직 웹뷰 위에 있다 — 다시 들어오면 그때 켠다. 켜 둔 때만 지켜본다.
      if (inside) {
        idle = setTimeout(() => {
          idle = null;
          set(false);
        }, idleMs);
      }
    },
    end() {
      stopIdle();
      set(false);
    },
    dispose() {
      stopIdle();
    },
  };
}
