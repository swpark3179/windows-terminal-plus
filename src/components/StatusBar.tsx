import { headingText, paneHeading } from '../lib/paneTitle';
import { activeSession, formatSavedAt, useStore } from '../state/store';
import { KIND_STYLE, ZOOM_BASE } from '../state/types';

/**
 * 아래 상태바 — 복원 여부 · **고른 창**(종류 · 폴더 또는 파일 · 배율) · 세션 배치 요약 · 마지막 기록.
 *
 * 예전에는 세션 id 와 긴 고정 단축키 문구가 자리를 차지했다. 단축키는 `? 단축키` 도움말로 옮겼다.
 */
export function StatusBar() {
  const snapshot = useStore((s) => s.snapshot);
  const restored = useStore((s) => s.restored);
  const snapshotPath = useStore((s) => s.snapshotPath);
  const sel = useStore((s) => s.sel);
  const home = useStore((s) => s.home);
  const liveCwd = useStore((s) => (s.sel ? s.liveCwds[s.sel] : undefined));
  const liveTitle = useStore((s) => (s.sel ? s.liveTitles[s.sel] : undefined));
  const openHelp = useStore((s) => s.openHelp);
  const session = activeSession(snapshot);

  if (!session || !snapshot) return null;

  const open = session.panes.filter((p) => p.kind !== 'empty').length;
  const empty = session.panes.filter((p) => p.kind === 'empty').length;
  const full = !!session.fullPaneId;
  const picked = session.panes.find((p) => p.id === sel && p.kind !== 'empty');
  const where = picked ? headingText(paneHeading(picked, { liveCwd, liveTitle, home })) : null;
  const detail = picked?.kind === 'term' ? (liveCwd ?? picked.cwd ?? where) : (picked?.path ?? where);

  return (
    <div className="statusbar">
      <div className="statusbar__badge">{restored ? '● 복원됨' : '● 새 스냅샷'}</div>
      {picked && picked.kind !== 'empty' && (
        <div className="statusbar__pane" title={detail ?? undefined}>
          <span className="statusbar__kind">{KIND_STYLE[picked.kind].label}</span>
          <span className="statusbar__where">{where}</span>
          {picked.kind !== 'image' && (
            <span className="statusbar__zoom">{Math.round((picked.zoom / ZOOM_BASE) * 100)}%</span>
          )}
        </div>
      )}
      <div className="statusbar__left">
        창 {open} · 빈 블럭 {empty} · grid {session.grid.cols}×{session.grid.rows}
        {full ? ' · 전체화면' : ''}
      </div>
      <div className="spacer" style={{ minWidth: 8 }} />
      <div className="statusbar__right" title={`${snapshotPath}\n세션 · 레이아웃 · 스크롤백을 종료 시 자동 기록`}>
        스냅샷 · {formatSavedAt(snapshot.savedAtEpoch)}
      </div>
      <button className="statusbar__help" title="단축키 보기" onClick={openHelp}>
        ? 단축키
      </button>
    </div>
  );
}
