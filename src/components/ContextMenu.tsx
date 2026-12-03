import { useEffect, useLayoutEffect, useRef } from 'react';
import { useExitMotion } from '../lib/motion';
import { defaultLaunchFor, shortLabel } from '../lib/launch';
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

/** 세션 탭(· 타이틀바의 지금 세션)과 창에서 뜨는 우클릭 메뉴. */
export function ContextMenu() {
  const ctx = useStore((s) => s.ctx);
  const snapshot = useStore((s) => s.snapshot);
  const close = useStore((s) => s.closeContext);
  const closeSessionList = useStore((s) => s.closeSessionList);
  const openSettings = useStore((s) => s.openSettings);
  const toggleEdit = useStore((s) => s.toggleEdit);
  const duplicateSession = useStore((s) => s.duplicateSession);
  const requestDeleteSession = useStore((s) => s.requestDeleteSession);
  const startRenameSession = useStore((s) => s.startRenameSession);
  const openNewSession = useStore((s) => s.openNewSession);
  const toggleTabs = useStore((s) => s.toggleTabs);
  const startRenamePane = useStore((s) => s.startRenamePane);
  const setPaneHeader = useStore((s) => s.setPaneHeader);
  const setMdMode = useStore((s) => s.setMdMode);
  const splitPane = useStore((s) => s.splitPane);
  const startMerge = useStore((s) => s.startMerge);
  const startSwap = useStore((s) => s.startSwap);
  const openTerminal = useStore((s) => s.openTerminal);
  const openTerminalMenu = useStore((s) => s.openTerminalMenu);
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

  // 세션 목록의 행에서 연 메뉴 — 메뉴가 닫힐 때 목록도 함께 닫는다.
  const fromList = ctx?.kind === 'session' && !!ctx.fromList;

  // 메뉴 밖을 누르면 닫는다. 목록에서 연 메뉴는 목록 밖을 눌렀을 때 목록도 같이 닫는다 —
  // 목록 안(검색 칸 · 다른 행)을 누른 것은 목록을 계속 쓰겠다는 것이라 메뉴만 걷는다.
  useEffect(() => {
    if (!ctx) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (boxRef.current?.contains(target)) return;
      close();
      const inList = target instanceof Element && !!target.closest('.session-list');
      if (fromList && !inList) closeSessionList();
    };
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [ctx, fromList, close, closeSessionList]);

  // 화면 밖으로 넘치지 않게 — 항목 수가 메뉴마다 달라 부르는 쪽이 높이를 짐작할 수 없다.
  // 그린 직후 실제 크기를 재어 안쪽으로 당긴다(오른쪽 끝 탭 · 아래쪽 창에서 연 메뉴).
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!ctx || !el) return;
    // 진입 모션이 줄여 그리는 중이라 getBoundingClientRect 가 아니라 배치 크기를 쓴다.
    const x = Math.max(4, Math.min(ctx.x, window.innerWidth - el.offsetWidth - 4));
    const y = Math.max(4, Math.min(ctx.y, window.innerHeight - el.offsetHeight - 4));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }, [ctx]);

  if (!ctx || !snapshot) return null;
  const session = activeSession(snapshot);
  if (!session) return null;

  let title = '';
  const items: Item[] = [];

  if (ctx.kind === 'session') {
    const target = snapshot.sessions.find((s) => s.id === ctx.id);
    title = target?.name ?? '';
    items.push(
      { key: 'new', icon: '＋', label: '새 세션…', shortcut: 'Ctrl+Shift+T', run: openNewSession },
      { key: 'set', icon: '⚙', label: '설정…', shortcut: 'Ctrl+,', run: openSettings },
      {
        key: 'ren',
        icon: '✎',
        label: '이름 바꾸기',
        shortcut: '탭 더블클릭',
        // 이름은 탭에서 제자리로 고친다 — 탭은 따로 한 줄이든 타이틀바 안이든 늘 보인다.
        run: () => startRenameSession(ctx.id),
      },
      { key: 'lay', icon: '⊞', label: '레이아웃 편집', shortcut: 'Ctrl+E', run: toggleEdit },
      { key: 'dup', icon: '⧉', label: '세션 복제', run: () => void duplicateSession(ctx.id) },
      {
        key: 'tabs',
        icon: '▤',
        label: snapshot.tabsOpen ? '탭을 타이틀바로 올리기' : '탭을 따로 한 줄로 펼치기',
        shortcut: 'Ctrl+B',
        run: toggleTabs,
      },
      {
        key: 'del',
        icon: '✕',
        label: '세션 삭제',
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
        {
          key: 'term',
          icon: '▮',
          label: (() => {
            const l = defaultLaunchFor(session, ctx.id);
            return `터미널 열기 (기본: ${l.elevated ? '🛡 ' : ''}${shortLabel(l)})`;
          })(),
          run: () => void openTerminal(ctx.id),
        },
        {
          key: 'term-other',
          icon: '⌄',
          label: '다른 터미널로 열기…',
          run: () => openTerminalMenu(ctx.id, { x: ctx.x, y: ctx.y }),
        },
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
            // 목록의 행에서 연 메뉴 — 항목을 골랐으면 목록도 할 일을 다 했다.
            if (fromList) closeSessionList();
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
