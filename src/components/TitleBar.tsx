import { getCurrentWindow } from '@tauri-apps/api/window';
import { activeSession, fullPane, useStore } from '../state/store';
import { DOT_COLORS } from '../state/types';

/**
 * 프레임리스 창의 상단 34px 바. 드래그 영역과 창 버튼을 직접 그린다.
 *
 * 지금 세션(이름 · 셸 · 폴더)과 그 세션에 대한 조작(전체화면 · 레이아웃 편집 · 설정)이 여기 있다 —
 * 예전 세션 헤더 줄을 걷어 내고 옮겨 왔다. 세션 탭 줄을 숨겨도, 창 하나가 전체화면이어도 늘 보인다.
 * 세션 이름을 누르면 세션 목록이 뜬다(탭 줄을 숨겼을 때 세션을 오가는 길).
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
  const session = activeSession(snapshot);
  const full = !!fullPane(session);
  // 다른 세션에서 벨이 울렸다 — 탭 줄을 숨겨 두었으면 여기가 유일한 표시다.
  const elsewhere = Object.keys(attention).some((id) => id !== session?.id);

  const win = getCurrentWindow();

  return (
    <div className="titlebar" data-tauri-drag-region>
      <div className="titlebar__dot" />
      <div className="titlebar__name" data-tauri-drag-region>
        Terminal++
      </div>
      <div className="vline" style={{ height: 15 }} />
      {session && (
        <button
          className="titlebar__crumb"
          title={`${session.name}\n${session.cwd} · ${session.shell}\n누르면 세션 목록`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openSessionList({ x: r.left, y: r.bottom + 4 });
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
      <div className="spacer" data-tauri-drag-region />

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
