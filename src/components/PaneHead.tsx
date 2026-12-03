import { paneHeading } from '../lib/paneTitle';
import { useStore } from '../state/store';
import { KIND_STYLE, ZOOM_BASE, type Pane } from '../state/types';
import { InlineEdit } from './InlineEdit';

/**
 * 창 제목줄 — 종류 배지 · 제목 · 상태 칩 · 확대 · 전체화면 · 메뉴 · 닫기.
 *
 * 제목은 `lib/paneTitle.ts` 가 정한다: 사용자가 붙인 제목 → 터미널의 지금 폴더(pwd) → 셸 제목 → 창 이름.
 * 폴더는 마지막 폴더를 굵게 고정하고 앞부분만 흐리게 잘라, 좁은 창에서도 어디인지가 남는다.
 */
export function PaneHead({
  pane,
  full,
  admin = false,
  onMenu,
}: {
  pane: Pane;
  full: boolean;
  /** 관리자 권한 터미널 — 배지를 단다. */
  admin?: boolean;
  onMenu: (e: React.MouseEvent) => void;
}) {
  const requestClosePane = useStore((s) => s.requestClosePane);
  const zoomBy = useStore((s) => s.zoomBy);
  const zoomReset = useStore((s) => s.zoomReset);
  const setMdMode = useStore((s) => s.setMdMode);
  const toggleFull = useStore((s) => s.toggleFull);
  const renamePane = useStore((s) => s.renamePane);
  const cancelRenamePane = useStore((s) => s.cancelRenamePane);
  const liveTitle = useStore((s) => s.liveTitles[pane.id]);
  const liveCwd = useStore((s) => s.liveCwds[pane.id]);
  const home = useStore((s) => s.home);
  const renaming = useStore((s) => s.renamingPane === pane.id);
  const resuming = useStore((s) => s.resuming[pane.id]);

  if (pane.kind === 'empty') return null;
  const kind = KIND_STYLE[pane.kind];
  const dark = pane.kind === 'term';
  const heading = paneHeading(pane, { liveCwd, liveTitle, home });
  const main = heading.main;

  return (
    <div
      className={`pane__head${dark ? ' pane__head--dark' : ''}`}
      onContextMenu={onMenu}
      onDoubleClick={(e) => {
        // 창 제목줄 더블클릭 = 전체화면 토글. 줄 안의 버튼·입력칸은 제 일을 하게 둔다.
        if ((e.target as Element).closest('button, input')) return;
        void toggleFull(pane.id);
      }}
    >
      <div className="pane__kind" style={{ color: kind.fg, borderColor: kind.ring, background: kind.bg }}>
        {kind.label}
      </div>

      {renaming ? (
        <InlineEdit
          className="pane__rename"
          ariaLabel="창 제목"
          value={pane.customTitle ?? ''}
          placeholder={
            pane.kind === 'term' ? '비워 두면 지금 폴더를 보여 줍니다' : '비워 두면 파일 이름을 보여 줍니다'
          }
          onSubmit={(next) => void renamePane(pane.id, next)}
          onCancel={cancelRenamePane}
        />
      ) : (
        <div className="pane__title" title={heading.tooltip}>
          {main.kind === 'path' ? (
            <span className="pane__title-main pane__title-main--path">
              {main.parent && (
                <span className="pane__parent">
                  <bdi>{main.parent}</bdi>
                </span>
              )}
              <span className="pane__leaf">{main.leaf}</span>
            </span>
          ) : (
            <span className={`pane__title-main${pane.customTitle ? ' pane__title-main--custom' : ''}`}>
              {main.text}
            </span>
          )}
          {heading.sub && <span className="pane__sub">{heading.sub}</span>}
        </div>
      )}

      {admin && (
        <div className="pane__admin" title="관리자 권한으로 도는 터미널">
          🛡 관리자
        </div>
      )}
      {resuming && (
        <div className="pane__resume" title={`앱을 다시 켜며 ${resuming} 대화를 이어 붙이는 중`}>
          ↻ {resuming} 이어가는 중
        </div>
      )}
      {pane.dirty && (
        <div className="pane__dirty" title="저장되지 않은 변경 · Ctrl+S">
          ●
        </div>
      )}
      {pane.kind === 'md' && (
        <div className="md-toggle">
          <button
            className={pane.mode !== 'edit' ? 'is-on' : ''}
            onClick={(e) => {
              e.stopPropagation();
              void setMdMode(pane.id, 'view');
            }}
          >
            뷰어
          </button>
          <button
            className={pane.mode === 'edit' ? 'is-on' : ''}
            onClick={(e) => {
              e.stopPropagation();
              void setMdMode(pane.id, 'edit');
            }}
          >
            에디터
          </button>
        </div>
      )}

      {pane.kind !== 'image' && (
        <div className="zoom">
          <button
            className="zoom__btn"
            title="축소 · Ctrl+−"
            onClick={(e) => {
              e.stopPropagation();
              void zoomBy(pane.id, -1);
            }}
          >
            −
          </button>
          <button
            className="zoom__pct"
            title="100% 로 되돌리기"
            onClick={(e) => {
              e.stopPropagation();
              void zoomReset(pane.id);
            }}
          >
            {Math.round((pane.zoom / ZOOM_BASE) * 100)}%
          </button>
          <button
            className="zoom__btn"
            title="확대 · Ctrl++"
            onClick={(e) => {
              e.stopPropagation();
              void zoomBy(pane.id, 1);
            }}
          >
            ＋
          </button>
        </div>
      )}

      <button
        className={`pane__icon${full ? ' pane__icon--on' : ''}`}
        title={
          full
            ? '창 모드로 · Ctrl+Shift+F (제목줄 더블클릭)'
            : '이 창만 전체화면 · Ctrl+Shift+F (제목줄 더블클릭)'
        }
        onClick={(e) => {
          e.stopPropagation();
          void toggleFull(pane.id);
        }}
      >
        {full ? '⤡' : '⤢'}
      </button>
      <button className="pane__icon" title="창 메뉴 · 제목 바꾸기 · 제목줄 숨기기" onClick={onMenu}>
        ⋮
      </button>
      <button
        className="pane__icon pane__icon--close"
        title="닫기 · 빈 블럭으로"
        onClick={(e) => {
          e.stopPropagation();
          requestClosePane(pane.id);
        }}
      >
        ✕
      </button>
    </div>
  );
}
