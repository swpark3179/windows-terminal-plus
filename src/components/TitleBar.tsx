import { getCurrentWindow } from '@tauri-apps/api/window';
import { activeSession, fullPane, useStore } from '../state/store';
import { DOT_COLORS } from '../state/types';
import { SessionTabs } from './SessionTabs';

/**
 * 프레임리스 창의 상단 34px 바. 드래그 영역과 창 버튼을 직접 그린다.
 *
 * 세션 자리에는 둘 중 하나가 온다(`Ctrl+B` 로 바꾼다).
 * - 탭을 따로 한 줄로 펼쳤으면: 지금 세션(이름 · 셸 · 폴더). 누르면 세션 목록, 우클릭은 세션 메뉴.
 * - 탭을 타이틀바로 올렸으면: 세션 탭 전부와 `＋` — 세로 한 줄을 아끼면서도 세션이 다 보인다.
 *
 * 그 세션에 대한 조작(전체화면 · 레이아웃 편집 · 설정)도 여기 있다 — 예전 세션 헤더 줄을 걷어 내고
 * 옮겨 왔다. 창 하나가 전체화면이어도 늘 보인다. 남는 자리(`spacer`)가 창을 끄는 곳이라 탭이
 * 아무리 많아도 조금은 남겨 둔다.
 */
export function TitleBar() {
  const snapshot = useStore((s) => s.snapshot);
  const editMode = useStore((s) => s.editMode);
  const attention = useStore((s) => s.attention);
  const openPalette = useStore((s) => s.openPalette);
  const toggleFull = useStore((s) => s.toggleFull);
  const toggleEdit = useStore((s) => s.toggleEdit);
  const openSettings = useStore((s) => s.openSettings);
  const openSessionList = useStore((s) => s.openSessionList);
  const openContext = useStore((s) => s.openContext);
  const session = activeSession(snapshot);
  const full = !!fullPane(session);
  // 다른 세션에서 벨이 울렸다 — 크럼 옆에도 점을 찍는다(탭이 타이틀바에 있으면 탭 · 화살표가 알린다).
  const elsewhere = Object.keys(attention).some((id) => id !== session?.id);
  const tabsHere = !!snapshot && !snapshot.tabsOpen;

  const win = getCurrentWindow();

  return (
    <div className={`titlebar${tabsHere ? ' titlebar--tabs' : ''}`} data-tauri-drag-region>
      <div className="titlebar__dot" />
      <div className="titlebar__name" data-tauri-drag-region>
        Terminal++
      </div>
      <div className="vline" style={{ height: 15 }} />
      {tabsHere && <SessionTabs placement="title" />}
      {session && !tabsHere && (
        <button
          className="titlebar__crumb"
          title={`${session.name}\n${session.cwd} · ${session.shell}\n누르면 세션 목록 · 우클릭은 세션 메뉴`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openSessionList({ x: r.left, y: r.bottom + 4 });
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            openContext({ kind: 'session', id: session.id, x: e.clientX, y: e.clientY });
          }}
        >
          <span
            className="titlebar__crumb-dot"
            style={{ background: DOT_COLORS[session.color % DOT_COLORS.length] }}
          />
          <span className="titlebar__crumb-name">{session.name}</span>
          <span className="titlebar__crumb-meta">
            {session.shell} · {session.cwd}
          </span>
          {elsewhere && <span className="tab__alert" title="다른 세션에 벨 · 알림이 왔습니다" />}
          <span className="titlebar__crumb-caret">⌄</span>
        </button>
      )}
      <div className="spacer titlebar__drag" data-tauri-drag-region />

      {session && (
        <div className="titlebar__actions">
          <button
            className={`title-btn${full ? ' title-btn--on' : ''}`}
            onClick={() => void toggleFull()}
            title={full ? '창 모드로 · Ctrl+Shift+F' : '고른 창만 이 세션을 가득 채우기 · Ctrl+Shift+F'}
            aria-label={full ? '창 모드' : '전체화면'}
          >
            <span className="title-btn__icon">{full ? '⤡' : '⤢'}</span>
            <span className="title-btn__label">{full ? '창 모드' : '전체화면'}</span>
          </button>
          <button
            className={`title-btn${editMode ? ' title-btn--on' : ''}`}
            onClick={toggleEdit}
            title="레이아웃 편집 · Ctrl+E"
            aria-label="레이아웃 편집"
          >
            <span className="title-btn__icon">⊞</span>
            <span className="title-btn__label">레이아웃 편집</span>
          </button>
          <button
            className="title-btn title-btn--square"
            title="세션 설정 · Ctrl+,"
            aria-label="세션 설정"
            onClick={openSettings}
          >
            ⚙
          </button>
        </div>
      )}

      <button className="palette-hint" onClick={openPalette}>
        명령 팔레트 Ctrl+Shift+P
      </button>

      <div className="wincontrols">
        <button className="wincontrol" title="최소화" onClick={() => void win.minimize()}>
          ─
        </button>
        <button
          className="wincontrol"
          title="최대화"
          style={{ fontSize: 10 }}
          onClick={() => void win.toggleMaximize()}
        >
          ▢
        </button>
        <button
          className="wincontrol wincontrol--close"
          title="닫기"
          style={{ fontSize: 12 }}
          onClick={() => void win.close()}
        >
          ✕
        </button>
      </div>
    </div>
  );
}
