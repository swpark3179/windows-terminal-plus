import { isAdminPane, shortLabel } from '../lib/launch';
import { activePanes, useStore } from '../state/store';
import type { Pane, Session } from '../state/types';
import { ImagePane } from './ImagePane';
import { MarkdownPane } from './MarkdownPane';
import { PaneHead } from './PaneHead';
import { TerminalOpenButton } from './TerminalPicker';
import { TerminalPane } from './TerminalPane';
import { TextPane } from './TextPane';

/** 빈 블럭 — 터미널을 띄우거나, 있는 파일을 열거나, 새 파일을 만드는 자리. */
function EmptyBody({ pane, session }: { pane: Pane; session: Session }) {
  const openPicker = useStore((s) => s.openPicker);
  const openNewFile = useStore((s) => s.openNewFile);
  // 터미널을 나눠 생긴 블럭이면 여기서 여는 터미널은 나눠 준 터미널의 **지금** 폴더에서 뜬다.
  // 최종 판정은 열 때 Rust 가 셸의 실시간 값으로 한다 — 여기서는 지금 아는 폴더로 미리 알려 준다.
  const snapshot = useStore((s) => s.snapshot);
  const origin = pane.splitFrom;
  const source = origin ? activePanes(snapshot).find((p) => p.id === origin.paneId) : undefined;
  const inheritCwd = origin ? (source?.kind === 'term' ? source.cwd : null) ?? origin.cwd : null;
  const inheritShell = origin?.launch ? shortLabel(origin.launch) : null;

  return (
    <div className="empty-body">
      <div className="empty-body__label">
        r{pane.r} · c{pane.c} 빈 블럭
      </div>
      <div className="empty-body__actions">
        <TerminalOpenButton pane={pane} session={session} />
        <button
          className="empty-btn"
          onClick={(e) => {
            e.stopPropagation();
            openPicker(pane.id);
          }}
        >
          ◫ 파일 열기
        </button>
        <button
          className="empty-btn"
          onClick={(e) => {
            e.stopPropagation();
            openNewFile(pane.id);
          }}
        >
          ✚ 새 파일
        </button>
      </div>
      <div className="empty-body__hint" title={inheritCwd ?? undefined}>
        {inheritCwd
          ? `터미널은 나눠 준 터미널${inheritShell ? `(${inheritShell})` : ''}의 폴더에서 시작합니다 · ${inheritCwd}`
          : '파일을 이 블럭으로 드래그해도 열립니다'}
      </div>
    </div>
  );
}

export function PaneView({
  pane,
  session,
  full = false,
  behind = false,
}: {
  pane: Pane;
  session: Session;
  /** 이 창 혼자 세션 영역을 채우고 있는가 (전체화면). */
  full?: boolean;
  /** 다른 창이 전체화면이라 그 뒤에 숨어 있는가. 지우지 않고 숨겨 두어 셸·화면이 그대로 산다. */
  behind?: boolean;
}) {
  const editMode = useStore((s) => s.editMode);
  const sel = useStore((s) => s.sel);
  const mergeSet = useStore((s) => s.mergeSet);
  const dragMerge = useStore((s) => s.dragMerge);
  const paneMouseDown = useStore((s) => s.paneMouseDown);
  const paneMouseEnter = useStore((s) => s.paneMouseEnter);
  const openContext = useStore((s) => s.openContext);
  const preview = useStore((s) => (s.splitPreview?.paneId === pane.id ? s.splitPreview.dir : null));
  const resuming = useStore((s) => s.resuming[pane.id]);
  const elevation = useStore((s) => s.elevation);
  /** `held` 창을 다시 열 때마다 하나씩 는다 — 터미널 화면을 새로 붙인다. */
  const reopen = useStore((s) => s.reopenSeq[pane.id] ?? 0);
  const admin = isAdminPane(session, pane, elevation);

  const inMerge = !!mergeSet?.includes(pane.id);
  const marked = inMerge || (editMode && sel === pane.id);
  // 평소 모드의 "고른 창" — 저장·확대·전체화면이 이 창에 작동한다. 창이 하나뿐이면 표시할 이유가 없다.
  const selected = !editMode && !full && sel === pane.id && session.panes.length > 1;
  const dimmed = dragMerge && !!mergeSet && !inMerge;
  const isEmpty = pane.kind === 'empty';
  /** 제목줄을 숨긴 창. 고른 창 표시는 제목줄 밑줄 대신 테두리로 한다. */
  const headless = !isEmpty && !!pane.headerHidden;

  const onCtx = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openContext({
      kind: 'pane',
      id: pane.id,
      x: Math.min(e.clientX, window.innerWidth - 224),
      y: Math.min(e.clientY, window.innerHeight - 360),
    });
  };

  return (
    <div
      data-pane={pane.id}
      className={[
        'pane',
        isEmpty ? 'pane--empty' : '',
        headless ? 'pane--headless' : '',
        headless && pane.kind === 'term' ? 'pane--headless-dark' : '',
        marked ? 'pane--marked' : '',
        selected ? 'pane--selected' : '',
        dimmed ? 'pane--dimmed' : '',
        full ? 'pane--full' : '',
        behind ? 'pane--behind' : '',
        admin ? 'pane--admin' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        gridArea: full ? '1 / 1 / -1 / -1' : `${pane.r} / ${pane.c} / span ${pane.rs} / span ${pane.cs}`,
      }}
      onMouseDown={() => paneMouseDown(pane.id)}
      onMouseEnter={() => paneMouseEnter(pane.id)}
      onContextMenu={onCtx}
    >
      {!isEmpty && !headless && <PaneHead pane={pane} full={full} admin={admin} onMenu={onCtx} />}
      {/* 제목줄을 숨긴 창 — 저장하지 않은 변경 · AI 이어가기 · 관리자만은 모서리에 남겨 둔다. */}
      {headless && (pane.dirty || resuming || admin) && (
        <div className="pane__corner" aria-hidden="true">
          {admin && (
            <span className="pane__corner-admin" title="관리자 권한 터미널">
              🛡
            </span>
          )}
          {resuming && <span className="pane__corner-chip">↻ {resuming}</span>}
          {pane.dirty && (
            <span className="pane__corner-dirty" title="저장되지 않은 변경 · Ctrl+S">
              ●
            </span>
          )}
        </div>
      )}

      {preview && (
        <div className={`split-preview split-preview--${preview}`} aria-hidden="true">
          <div className="split-preview__half" />
        </div>
      )}
      {isEmpty && <EmptyBody pane={pane} session={session} />}
      {pane.kind === 'term' && (
        <TerminalPane key={`${pane.id}:${reopen}`} pane={pane} sessionId={session.id} />
      )}
      {pane.kind === 'text' && <TextPane pane={pane} sessionId={session.id} />}
      {pane.kind === 'md' && <MarkdownPane pane={pane} sessionId={session.id} />}
      {pane.kind === 'image' && <ImagePane pane={pane} sessionId={session.id} />}
    </div>
  );
}
