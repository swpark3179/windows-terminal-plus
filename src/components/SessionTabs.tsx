import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motionAllowed } from '../lib/motion';
import { overflows, pageScroll, revealScroll, scrollEdges, type Span } from '../lib/tabScroll';
import { useStore } from '../state/store';
import { DOT_COLORS, type Session } from '../state/types';
import { InlineEdit } from './InlineEdit';

/** 이만큼은 움직여야 끌기로 본다 — 손 떨림으로 탭 순서가 바뀌지 않게. */
const DRAG_THRESHOLD = 4;
/** 끄는 탭이 줄 가장자리에서 이만큼 안쪽에 들어오면 그쪽으로 줄을 민다 — 가려진 자리에도 놓을 수 있게. */
const DRAG_EDGE = 28;
const DRAG_NUDGE = 14;

/** 끄는 동안의 미리보기 순서 — 끄는 탭을 빼고 `to` 자리에 끼운다. */
function previewOrder(sessions: Session[], drag: { id: string; to: number } | null): Session[] {
  if (!drag) return sessions;
  const moving = sessions.find((s) => s.id === drag.id);
  if (!moving) return sessions;
  const rest = sessions.filter((s) => s.id !== drag.id);
  rest.splice(Math.min(drag.to, rest.length), 0, moving);
  return rest;
}

/** 탭이 줄 내용에서 차지하는 구간 — 스크롤한 만큼을 되돌려 더한다. */
function spanOf(list: HTMLElement, tab: HTMLElement): Span {
  const base = list.getBoundingClientRect().left - list.scrollLeft;
  const r = tab.getBoundingClientRect();
  return { left: r.left - base, right: r.right - base };
}

function tabEls(list: HTMLElement | null): HTMLElement[] {
  return Array.from(list?.querySelectorAll<HTMLElement>('[data-session]') ?? []);
}

/** 세션 목록 드롭다운(300px)이 화면 밖으로 나가지 않게. */
function listAnchor(btn: HTMLElement) {
  const r = btn.getBoundingClientRect();
  const x = Math.max(8, Math.min(r.right - 300, window.innerWidth - 308));
  return { x, y: r.bottom + 4 };
}

interface ScrollState {
  /** 탭이 줄에 다 들어가지 않는다 — `‹` `›` 를 보인다. */
  overflow: boolean;
  left: boolean;
  right: boolean;
  /** 그쪽에 가려진 탭에 벨 · 알림이 와 있다 — 화살표에 점을 찍는다. */
  alertLeft: boolean;
  alertRight: boolean;
}

const FITS: ScrollState = { overflow: false, left: false, right: false, alertLeft: false, alertRight: false };

const sameScroll = (a: ScrollState, b: ScrollState) =>
  a.overflow === b.overflow &&
  a.left === b.left &&
  a.right === b.right &&
  a.alertLeft === b.alertLeft &&
  a.alertRight === b.alertRight;

/** 지금 줄을 잰다. 알림 점은 탭이 통째로 보이지 않으면 가려진 것으로 친다. */
function readScroll(el: HTMLElement | null): ScrollState {
  if (!el || !overflows(el)) return FITS;
  const viewRight = el.scrollLeft + el.clientWidth;
  const alerted = Array.from(el.querySelectorAll<HTMLElement>('.tab--alert')).map((t) => spanOf(el, t));
  return {
    overflow: true,
    ...scrollEdges(el),
    alertLeft: alerted.some((t) => t.left < el.scrollLeft - 1),
    alertRight: alerted.some((t) => t.right > viewRight + 1),
  };
}

/**
 * 세션 탭 — 세션을 만든 순서대로 가로로 늘어선다.
 *
 * 자리는 두 가지다(`Ctrl+B` 로 바꾼다, 스냅샷의 `tabsOpen`).
 * - `row`: 타이틀바 아래 따로 한 줄. 탭이 넓다.
 * - `title`: 타이틀바 안 — 세로 한 줄을 아낀다. 예전에는 이 상태가 "탭 줄 숨기기" 여서 타이틀바에
 *   지금 세션 하나만 남았고, 다른 세션 · `＋` · 우클릭 메뉴가 모두 사라졌다. 이제는 어느 쪽이든
 *   모든 세션이 보인다.
 *
 * 탭이 넘치면 양쪽에 `‹` `›` 가 나와 가려진 탭을 한 쪽씩 넘겨 보여 준다(세로 휠로도 넘어간다).
 * 가려진 탭에 알림이 오면 그쪽 화살표에 점이 찍힌다. 고른 탭은 늘 보이는 자리로 끌려 온다.
 * `＋` 는 탭 바로 뒤에 붙어 넘쳐도 밀려나지 않는다.
 *
 * 클릭 = 전환, 더블클릭 · F2 = 이름 바꾸기, 가운데 클릭 · ✕ = 닫기(실행 중이면 먼저 묻는다),
 * 우클릭 = 세션 메뉴, 끌기 = 순서 바꾸기. 끌기는 마우스 이벤트로 직접 한다 — 이 웹뷰는 OS 파일
 * 드롭을 받으려고 네이티브 드롭 처리를 켜 두어서 HTML5 드래그 이벤트가 오지 않는다.
 */
export function SessionTabs({ placement }: { placement: 'row' | 'title' }) {
  const snapshot = useStore((s) => s.snapshot);
  const attention = useStore((s) => s.attention);
  const renaming = useStore((s) => s.renamingSession);
  const activate = useStore((s) => s.activateSession);
  const openContext = useStore((s) => s.openContext);
  const requestDelete = useStore((s) => s.requestDeleteSession);
  const startRename = useStore((s) => s.startRenameSession);
  const renameSession = useStore((s) => s.renameSession);
  const cancelRename = useStore((s) => s.cancelRenameSession);
  const moveSession = useStore((s) => s.moveSession);
  const openNewSession = useStore((s) => s.openNewSession);
  const toggleTabs = useStore((s) => s.toggleTabs);
  const openSessionList = useStore((s) => s.openSessionList);
  const listRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const [scroll, setScroll] = useState<ScrollState>(FITS);
  /** 끌기로 끝난 누름 뒤의 click 은 버린다. */
  const dragged = useRef(false);

  const activeId = snapshot?.activeId;
  const shown = !!snapshot && (placement === 'row') === !!snapshot.tabsOpen;

  /** 넘치는지 · 어느 쪽으로 더 넘길 수 있는지 다시 잰다. 바뀌었을 때만 다시 그린다. */
  const measure = useCallback(() => {
    const next = readScroll(listRef.current);
    setScroll((prev) => (sameScroll(prev, next) ? prev : next));
  }, []);

  // 탭이 늘거나 줄거나 이름이 바뀌거나 알림이 오면 그린 직후에 잰다.
  useLayoutEffect(measure);

  // 창 크기가 바뀌어 줄 폭이 달라질 때.
  useEffect(() => {
    const el = listRef.current;
    if (!shown || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [shown, measure]);

  // 고른 탭이 가려지지 않게 — 새 세션은 맨 끝에 붙고 곧바로 골라진다. 화살표가 막 나타나 줄이
  // 좁아졌을 때도 다시 맞춘다.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!shown || !el || !activeId) return;
    const tab = tabEls(el).find((t) => t.dataset.session === activeId);
    if (!tab) return;
    const left = revealScroll(spanOf(el, tab), el);
    if (left !== el.scrollLeft) {
      el.scrollLeft = left;
      measure();
    }
  }, [shown, activeId, scroll.overflow, measure]);

  if (!snapshot || !shown) return null;

  const sessions = previewOrder(snapshot.sessions, drag);
  const closable = snapshot.sessions.length > 1;

  /** `‹`(-1) · `›`(+1) — 가려진 탭이 한 쪽 분량 보이도록 넘긴다. */
  const page = (dir: -1 | 1) => {
    const el = listRef.current;
    if (!el) return;
    const left = pageScroll(
      tabEls(el).map((t) => spanOf(el, t)),
      el,
      dir,
    );
    if (motionAllowed() && typeof el.scrollTo === 'function') {
      el.scrollTo({ left, behavior: 'smooth' }); // 다 넘어가면 scroll 이벤트가 다시 잰다
    } else {
      el.scrollLeft = left;
      measure();
    }
  };

  const beginDrag = (e: React.MouseEvent, id: string) => {
    const startX = e.clientX;
    let to: number | null = null;
    dragged.current = false;

    const onMove = (ev: MouseEvent) => {
      if (to === null && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD) return;
      const list = listRef.current;
      if (list) {
        const r = list.getBoundingClientRect();
        if (ev.clientX < r.left + DRAG_EDGE) list.scrollLeft -= DRAG_NUDGE;
        else if (ev.clientX > r.right - DRAG_EDGE) list.scrollLeft += DRAG_NUDGE;
      }
      const tabs = tabEls(list).filter((el) => el.dataset.session !== id);
      // 끄는 탭을 뺀 나머지 중 가운데가 커서보다 왼쪽인 탭의 수 = 놓일 자리.
      const next = tabs.filter((el) => {
        const r = el.getBoundingClientRect();
        return ev.clientX > r.left + r.width / 2;
      }).length;
      dragged.current = true;
      if (next !== to) {
        to = next;
        setDrag({ id, to: next });
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setDrag(null);
      if (to !== null) void moveSession(id, to);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className={`tabs tabs--${placement}${drag ? ' tabs--dragging' : ''}`}>
      <div className="tabs__strip">
        {scroll.overflow && (
          <button
            className={`tabs__scroll${scroll.alertLeft ? ' tabs__scroll--alert' : ''}`}
            title={scroll.alertLeft ? '앞쪽 탭 보기 · 가려진 탭에 알림이 왔습니다' : '앞쪽 탭 보기'}
            aria-label="앞쪽 탭 보기"
            disabled={!scroll.left}
            onClick={() => page(-1)}
          >
            ‹
          </button>
        )}
        <div
          className="tabs__list"
          ref={listRef}
          role="tablist"
          aria-label="세션"
          onScroll={measure}
          onWheel={(e) => {
            // 세로 휠로도 넘치는 탭을 넘겨 볼 수 있게.
            const el = listRef.current;
            if (el && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
          }}
        >
          {sessions.map((s) => {
            const active = s.id === snapshot.activeId;
            const ai = s.panes.some((p) => p.ai);
            const alert = !!attention[s.id];
            const editing = renaming === s.id;
            return (
              <div
                key={s.id}
                data-session={s.id}
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={[
                  'tab',
                  active ? 'tab--active' : '',
                  drag?.id === s.id ? 'tab--dragging' : '',
                  alert ? 'tab--alert' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                title={`${s.name}\n${s.cwd} · ${s.shell}`}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    // 가운데 버튼의 자동 스크롤을 막는다 — 닫기는 auxclick 에서.
                    e.preventDefault();
                    return;
                  }
                  if (e.button !== 0 || editing) return;
                  if (!active) void activate(s.id);
                  beginDrag(e, s.id);
                }}
                onClick={(e) => {
                  if (dragged.current) {
                    dragged.current = false;
                    e.preventDefault();
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button !== 1) return;
                  e.preventDefault();
                  requestDelete(s.id);
                }}
                onDoubleClick={() => startRename(s.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!active) void activate(s.id);
                  openContext({ kind: 'session', id: s.id, x: e.clientX, y: e.clientY });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'F2') {
                    e.preventDefault();
                    startRename(s.id);
                  }
                }}
              >
                <span className="tab__dot" style={{ background: DOT_COLORS[s.color % DOT_COLORS.length] }} />
                {editing ? (
                  <InlineEdit
                    className="tab__rename"
                    ariaLabel="세션 이름"
                    value={s.name}
                    onSubmit={(name) => void renameSession(s.id, name)}
                    onCancel={cancelRename}
                  />
                ) : (
                  <span className="tab__name">{s.name}</span>
                )}
                {ai && (
                  <span className="ai-badge" title="AI 실행 중">
                    AI
                  </span>
                )}
                {alert && <span className="tab__alert" title="보지 않는 동안 벨 · 알림이 왔습니다" />}
                {closable && !editing && (
                  <button
                    className="tab__close"
                    title="세션 닫기 · 가운데 클릭"
                    aria-label={`${s.name} 닫기`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      requestDelete(s.id);
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {scroll.overflow && (
          <button
            className={`tabs__scroll${scroll.alertRight ? ' tabs__scroll--alert' : ''}`}
            title={scroll.alertRight ? '뒤쪽 탭 보기 · 가려진 탭에 알림이 왔습니다' : '뒤쪽 탭 보기'}
            aria-label="뒤쪽 탭 보기"
            disabled={!scroll.right}
            onClick={() => page(1)}
          >
            ›
          </button>
        )}
      </div>

      <button
        className="tabs__btn tabs__btn--accent"
        title="새 세션 · Ctrl+Shift+T"
        aria-label="새 세션"
        onClick={openNewSession}
      >
        ＋
      </button>
      {placement === 'row' && <div className="spacer" />}
      <button
        className="tabs__btn"
        title="세션 목록 · 검색"
        aria-label="세션 목록"
        onClick={(e) => openSessionList(listAnchor(e.currentTarget))}
      >
        ⌄
      </button>
      {placement === 'row' && (
        <button
          className="tabs__btn"
          title="탭을 타이틀바로 올리기 · Ctrl+B"
          aria-label="탭을 타이틀바로"
          onClick={toggleTabs}
        >
          ⌃
        </button>
      )}
    </div>
  );
}
