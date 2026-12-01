import { useEffect, useRef, useState } from 'react';
import { useExitMotion } from '../lib/motion';
import { useStore } from '../state/store';
import { DOT_COLORS } from '../state/types';

/** 드롭다운 폭 — CSS 의 `.session-list` 와 같은 값. */
const WIDTH = 300;

/**
 * 세션 목록 드롭다운 — 탭 옆의 `⌄`, 또는 탭을 따로 한 줄로 펼쳤을 때 타이틀바의 세션 이름에서 연다.
 * 예전 사이드바의 검색과 행 모양을 그대로 이어 쓴다. ↑↓ 로 고르고 엔터로 간다.
 *
 * 행을 우클릭하면 목록을 띄워 둔 채 그 세션의 메뉴가 위에 뜬다. 예전에는 메뉴가 뜨면서 목록이
 * 닫혀, 세션이 많아 탭이 가려진 사람은 메뉴를 고른 뒤 어느 세션이었는지 다시 찾아야 했다.
 */
export function SessionList() {
  const at = useStore((s) => s.sessionList);
  const snapshot = useStore((s) => s.snapshot);
  const attention = useStore((s) => s.attention);
  const query = useStore((s) => s.query);
  const setQuery = useStore((s) => s.setQuery);
  const close = useStore((s) => s.closeSessionList);
  const activate = useStore((s) => s.activateSession);
  const openContext = useStore((s) => s.openContext);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const exitRef = useExitMotion(boxRef);
  const [pick, setPick] = useState(0);

  useEffect(() => {
    if (!at) return;
    setPick(0);
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (boxRef.current?.contains(target)) return;
      // 행을 우클릭해 연 세션 메뉴 위를 누른 것 — 목록은 메뉴가 닫을 때 같이 닫힌다
      // (`ContextMenu`). 여기서 먼저 닫으면 항목을 고르기도 전에 목록이 사라진다.
      if (target instanceof Element && target.closest('.menu')) return;
      close();
    };
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [at, close]);

  if (!at || !snapshot) return null;

  const q = query.trim().toLowerCase();
  const rows = snapshot.sessions.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || s.cwd.toLowerCase().includes(q),
  );
  const cur = Math.min(pick, Math.max(0, rows.length - 1));
  const go = (id: string) => {
    close();
    void activate(id);
  };

  return (
    <div
      className="session-list"
      ref={exitRef}
      style={{
        left: Math.max(8, Math.min(at.x, window.innerWidth - WIDTH - 8)),
        top: at.y,
      }}
    >
      <div className="session-list__search">
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPick(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setPick(Math.min(rows.length - 1, cur + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setPick(Math.max(0, cur - 1));
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (rows[cur]) go(rows[cur].id);
            }
          }}
          placeholder="세션 검색 · 이름 또는 폴더"
          aria-label="세션 검색"
          spellCheck={false}
        />
      </div>
      <div className="session-list__rows" role="listbox" aria-label="세션 목록">
        {rows.map((s, i) => {
          const open = s.panes.filter((p) => p.kind !== 'empty').length;
          return (
            <button
              key={s.id}
              role="option"
              aria-selected={i === cur}
              className={[
                'session-row',
                s.id === snapshot.activeId ? 'session-row--active' : '',
                i === cur ? 'session-row--pick' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onMouseEnter={() => setPick(i)}
              onClick={() => go(s.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                // 목록은 띄워 둔 채 그 세션의 메뉴를 연다 — 메뉴에서 고르거나 바깥을 눌러
                // 메뉴를 닫을 때 목록도 같이 닫힌다(`ContextMenu`).
                if (s.id !== snapshot.activeId) void activate(s.id, { keepList: true });
                openContext({ kind: 'session', id: s.id, x: e.clientX, y: e.clientY, fromList: true });
              }}
            >
              <span
                className="session-row__dot"
                style={{ background: DOT_COLORS[s.color % DOT_COLORS.length] }}
              />
              <span className="session-row__body">
                <span className="session-row__name">{s.name}</span>
                <span className="session-row__meta">
                  {s.shell} · {open} 창 · {s.grid.cols}×{s.grid.rows} · {s.cwd}
                </span>
              </span>
              {attention[s.id] && <span className="tab__alert" title="보지 않는 동안 벨 · 알림이 왔습니다" />}
              {s.panes.some((p) => p.ai) && (
                <span className="ai-badge" title="AI 실행 중">
                  AI
                </span>
              )}
            </button>
          );
        })}
        {rows.length === 0 && <div className="session-list__empty">일치하는 세션이 없습니다</div>}
      </div>
    </div>
  );
}
