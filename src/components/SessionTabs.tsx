import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { DOT_COLORS, type Session } from '../state/types';
import { InlineEdit } from './InlineEdit';

/** 이만큼은 움직여야 끌기로 본다 — 손 떨림으로 탭 순서가 바뀌지 않게. */
const DRAG_THRESHOLD = 4;

/** 끄는 동안의 미리보기 순서 — 끄는 탭을 빼고 `to` 자리에 끼운다. */
function previewOrder(sessions: Session[], drag: { id: string; to: number } | null): Session[] {
  if (!drag) return sessions;
  const moving = sessions.find((s) => s.id === drag.id);
  if (!moving) return sessions;
  const rest = sessions.filter((s) => s.id !== drag.id);
  rest.splice(Math.min(drag.to, rest.length), 0, moving);
  return rest;
}

/**
 * 위쪽 세션 탭 줄 (Ctrl+B 로 숨긴다).
 *
 * 클릭 = 전환, 더블클릭 = 이름 바꾸기, 가운데 클릭 · ✕ = 닫기(실행 중이면 먼저 묻는다), 우클릭 = 세션 메뉴,
 * 끌기 = 순서 바꾸기. 끌기는 마우스 이벤트로 직접 한다 — 이 웹뷰는 OS 파일 드롭을 받으려고 네이티브
 * 드롭 처리를 켜 두어서 HTML5 드래그 이벤트가 오지 않는다.
 */
export function SessionTabs() {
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
  /** 끌기로 끝난 누름 뒤의 click 은 버린다. */
  const dragged = useRef(false);

  const activeId = snapshot?.activeId;
  const open = !!snapshot?.tabsOpen;

  // 넘치는 탭 줄에서 고른 탭이 가려지지 않게.
  useEffect(() => {
    if (!open || !activeId) return;
    const el = listRef.current?.querySelector(`[data-session="${CSS.escape(activeId)}"]`);
    (el as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [open, activeId]);

  if (!snapshot || !open) return null;

  const sessions = previewOrder(snapshot.sessions, drag);
  const closable = snapshot.sessions.length > 1;

  const beginDrag = (e: React.MouseEvent, id: string) => {
    const startX = e.clientX;
    let to: number | null = null;
    dragged.current = false;

    const onMove = (ev: MouseEvent) => {
      if (to === null && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD) return;
      const tabs = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>('[data-session]') ?? [],
      ).filter((el) => el.dataset.session !== id);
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
    <div className={`tabs${drag ? ' tabs--dragging' : ''}`}>
      <div
        className="tabs__list"
        ref={listRef}
        role="tablist"
        aria-label="세션"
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
                openContext({
                  kind: 'session',
                  id: s.id,
                  x: Math.min(e.clientX, window.innerWidth - 224),
                  y: Math.min(e.clientY, window.innerHeight - 230),
                });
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

      <button
        className="tabs__btn tabs__btn--accent"
        title="새 세션 · Ctrl+Shift+T"
        aria-label="새 세션"
        onClick={openNewSession}
      >
        ＋
      </button>
      <div className="spacer" />
      <button
        className="tabs__btn"
        title="세션 목록 · 검색"
        aria-label="세션 목록"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openSessionList({ x: r.right - 300, y: r.bottom + 4 });
        }}
      >
        ⌄
      </button>
      <button className="tabs__btn" title="탭 줄 숨기기 · Ctrl+B" aria-label="탭 줄 숨기기" onClick={toggleTabs}>
        ⌃
      </button>
    </div>
  );
}
