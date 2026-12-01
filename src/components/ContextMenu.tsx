import { useEffect, useRef } from 'react';
import { useExitMotion } from '../lib/motion';
import { headingText, paneHeading } from '../lib/paneTitle';
import { terminalClipboard } from '../lib/terminalRegistry';
import { activeSession, useStore } from '../state/store';
import type { SplitDir } from '../state/types';

interface Item {
  key: string;
  icon: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  /** 마우스를 올리면 그 창 위에 새로 생길 칸을 미리 보여 준다. */
  preview?: SplitDir;
  run: () => void;
}

/** 세션 행과 창에서 뜨는 우클릭 메뉴. 항목 구성은 디자인 그대로. */
export function ContextMenu() {
  const ctx = useStore((s) => s.ctx);
  const snapshot = useStore((s) => s.snapshot);
  const close = useStore((s) => s.closeContext);
  const openSettings = useStore((s) => s.openSettings);
  const toggleEdit = useStore((s) => s.toggleEdit);
  const duplicateSession = useStore((s) => s.duplicateSession);
  const requestDeleteSession = useStore((s) => s.requestDeleteSession);
  const startRenameSession = useStore((s) => s.startRenameSession);
  const toggleTabs = useStore((s) => s.toggleTabs);
  const startRenamePane = useStore((s) => s.startRenamePane);
  const setPaneHeader = useStore((s) => s.setPaneHeader);
  const setMdMode = useStore((s) => s.setMdMode);
  const splitPane = useStore((s) => s.splitPane);
  const startMerge = useStore((s) => s.startMerge);
  const startSwap = useStore((s) => s.startSwap);
  const openTerminal = useStore((s) => s.openTerminal);
  const openPicker = useStore((s) => s.openPicker);
  const openNewFile = useStore((s) => s.openNewFile);
  const requestClosePane = useStore((s) => s.requestClosePane);
  const zoomReset = useStore((s) => s.zoomReset);
  const toggleFull = useStore((s) => s.toggleFull);
  const savePane = useStore((s) => s.savePane);
  const revealCwd = useStore((s) => s.revealCwd);
  const setSplitPreview = useStore((s) => s.setSplitPreview);
  const liveCwds = useStore((s) => s.liveCwds);
  const liveTitles = useStore((s) => s.liveTitles);
  const home = useStore((s) => s.home);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const exitRef = useExitMotion(boxRef);

  // 메뉴 밖을 누르면 닫는다.
  useEffect(() => {
    if (!ctx) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [ctx, close]);

  if (!ctx || !snapshot) return null;
  const session = activeSession(snapshot);
  if (!session) return null;

  let title = '';
  const items: Item[] = [];

  if (ctx.kind === 'session') {
    const target = snapshot.sessions.find((s) => s.id === ctx.id);
    title = target?.name ?? '';
    items.push(
      { key: 'set', icon: '⚙', label: '설정…', shortcut: 'Ctrl+,', run: openSettings },
      {
        key: 'ren',
        icon: '✎',
        label: '이름 바꾸기',
        shortcut: '탭 더블클릭',
        run: () => {
          // 이름은 탭에서 고친다 — 탭 줄을 숨겨 두었으면 다시 보인다.
          if (!snapshot.tabsOpen) toggleTabs();
          startRenameSession(ctx.id);
        },
      },
      { key: 'lay', icon: '⊞', label: '레이아웃 편집', shortcut: 'Ctrl+E', run: toggleEdit },
      { key: 'dup', icon: '⧉', label: '세션 복제', run: () => void duplicateSession(ctx.id) },
      {
        key: 'del',
        icon: '✕',
        label: '세션 삭제',
        shortcut: snapshot.sessions.length > 1 ? '가운데 클릭' : undefined,
        danger: true,
        run: () => requestDeleteSession(ctx.id),
      },
    );
  } else {
    const pane = session.panes.find((p) => p.id === ctx.id);
    if (!pane) return null;
    title =
      pane.kind === 'empty'
        ? '빈 블럭'
        : headingText(paneHeading(pane, { liveCwd: liveCwds[pane.id], liveTitle: liveTitles[pane.id], home }));

    items.push(
      {
        key: 'sh',
        icon: '⬍',
        label: '위·아래로 분할',
        preview: 'topBottom',
        run: () => void splitPane(ctx.id, 'topBottom'),
      },
      {
        key: 'sv',
        icon: '⬌',
        label: '좌·우로 분할',
        preview: 'leftRight',
        run: () => void splitPane(ctx.id, 'leftRight'),
      },
      {
        key: 'merge',
        icon: '⧉',
        label: '이 창부터 줄 병합 드래그',
        run: () => startMerge(ctx.id),
      },
      { key: 'swap', icon: '⇄', label: '이 창부터 위치 교환', run: () => startSwap(ctx.id) },
    );

    if (pane.kind !== 'empty') {
      items.push(
        { key: 'title', icon: '✎', label: '제목 바꾸기…', run: () => startRenamePane(ctx.id) },
        {
          key: 'head',
          icon: '▭',
          label: pane.headerHidden ? '제목줄 보이기' : '제목줄 숨기기',
          run: () => void setPaneHeader(ctx.id, !pane.headerHidden),
        },
      );
      // 제목줄을 숨기면 뷰어/에디터 전환 버튼도 함께 숨는다 — 여기서 이어 준다.
      if (pane.kind === 'md' && pane.headerHidden) {
        const editing = pane.mode === 'edit';
        items.push({
          key: 'md',
          icon: editing ? '◉' : '✎',
          label: editing ? '뷰어로 보기' : '에디터로 고치기',
          run: () => void setMdMode(ctx.id, editing ? 'view' : 'edit'),
        });
      }
    }

    if (pane.kind === 'term') {
      items.push(
        {
          key: 'copy',
          icon: '⧉',
          label: '복사',
          shortcut: 'Ctrl+Shift+C',
          run: () => void terminalClipboard(ctx.id)?.copy(),
        },
        {
          key: 'paste',
          icon: '⎘',
          label: '붙여넣기',
          shortcut: 'Ctrl+Shift+V',
          run: () => terminalClipboard(ctx.id)?.paste(),
        },
      );
    }

    if (pane.kind === 'empty') {
      items.push(
        { key: 'term', icon: '▮', label: '터미널 열기', run: () => void openTerminal(ctx.id) },
        { key: 'file', icon: '◫', label: '파일 열기…', run: () => openPicker(ctx.id) },
        { key: 'new', icon: '✚', label: '새 파일 만들기…', run: () => openNewFile(ctx.id) },
      );
    } else {
      if (pane.path) {
        items.push({
          key: 'save',
          icon: '⤓',
          label: '저장',
          shortcut: 'Ctrl+S',
          run: () => void savePane(ctx.id),
        });
      }
      items.push(
        {
          key: 'full',
          icon: session.fullPaneId === ctx.id ? '⤡' : '⤢',
          label: session.fullPaneId === ctx.id ? '창 모드로' : '이 창만 전체화면',
          shortcut: 'Ctrl+Shift+F',
          run: () => void toggleFull(ctx.id),
        },
        {
          key: 'reset',
          icon: '⊙',
          label: '확대 100%',
          shortcut: 'Ctrl+0',
          run: () => void zoomReset(ctx.id),
        },
        {
          key: 'close',
          icon: '✕',
          label: '창 닫기 · 빈 블럭으로',
          danger: true,
          run: () => requestClosePane(ctx.id),
        },
      );
    }

    // 맨 아래 — 이 터미널이 서 있는 폴더를 탐색기로. 어느 폴더인지는 Rust 가 셸의 실시간
    // 값으로 정하고(`commands/reveal.rs`), 물러난 자리에서 열었으면 토스트가 그렇다고 알린다.
    if (pane.kind === 'term') {
      items.push({
        key: 'reveal',
        icon: '↗',
        label: '탐색기로 열기',
        run: () => void revealCwd(ctx.id),
      });
    }
  }

  return (
    <div className="menu" ref={exitRef} style={{ left: ctx.x, top: ctx.y }}>
      <div className="menu__title">{title}</div>
      {items.map((m) => (
        <button
          key={m.key}
          className={`menu__item${m.danger ? ' menu__item--danger' : ''}`}
          onMouseEnter={
            m.preview ? () => setSplitPreview({ paneId: ctx.id, dir: m.preview! }) : undefined
          }
          onMouseLeave={m.preview ? () => setSplitPreview(null) : undefined}
          onClick={() => {
            close();
            m.run();
          }}
        >
          <span className="menu__icon">{m.icon}</span>
          <span className="menu__label">{m.label}</span>
          <span className="menu__shortcut">{m.shortcut ?? ''}</span>
        </button>
      ))}
    </div>
  );
}
