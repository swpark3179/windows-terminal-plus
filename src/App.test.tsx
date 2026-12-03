/**
 * UI 배선 스모크 테스트 — 특히 요구사항의 핵심인 병합 드래그.
 *
 * 병합 규칙 자체는 `rterm-core` 의 Rust 테스트가 지킨다. 여기서는
 * "드래그하면 판정을 물어보고, 시각적 표현이 뜨고, 거부되면 토스트만 뜬다" 를 확인한다.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// vi.mock 은 파일 최상단에서 호이스팅된다. 팩토리 안에서만 가짜 백엔드를 끌어온다.
vi.mock('@tauri-apps/api/core', async () => {
  const { fakeInvoke } = await import('./test/backend');
  return {
    invoke: (cmd: string, args?: unknown) => fakeInvoke(cmd, args),
    Channel: class {
      onmessage: ((data: ArrayBuffer) => void) | null = null;
    },
  };
});

vi.mock('@tauri-apps/api/window', async () => {
  const { windowStub } = await import('./test/backend');
  return { getCurrentWindow: () => windowStub };
});

// OS 파일 끌기 — 앱이 붙인 처리기를 붙잡아 두었다가 테스트가 네이티브 이벤트를 흉내 내 부른다.
const dragDrop = vi.hoisted(() => ({
  handler: null as null | ((event: { payload: Record<string, unknown> }) => void),
}));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (fn: (event: { payload: Record<string, unknown> }) => void) => {
      dragDrop.handler = fn;
      return Promise.resolve(() => {});
    },
  }),
}));

vi.mock('@tauri-apps/api/event', async () => {
  const { fakeListen } = await import('./test/backend');
  return { listen: fakeListen };
});
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: () => Promise.resolve(null) }));

// jsdom 에는 캔버스/WebGL 이 없으므로 xterm 은 통째로 스텁으로 바꾼다.
// (스크롤 막대가 쓰는 버퍼·이벤트까지 필요하므로 터미널 테스트와 같은 스텁을 나눠 쓴다.)
vi.mock('@xterm/xterm', async () => {
  const { StubTerminal } = await import('./test/xtermStub');
  return { Terminal: StubTerminal };
});
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    onContextLoss() {
      return { dispose() {} };
    }
    dispose() {}
  },
}));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('@xterm/addon-clipboard', () => ({ ClipboardAddon: class {}, Base64: class {} }));

import { App } from './App';
import { DROP_IDLE_MS } from './lib/fileDrop';
import { terminalFocused } from './lib/keys';
import { useStore } from './state/store';
import { lastTerminal } from './test/xtermStub';
import {
  EMPTY_PANE,
  NEW_SESSION,
  NEW_TERM_PANE,
  SPLIT_PANE,
  TERM_CWD,
  SECOND_SESSION,
  SECOND_TERM_PANE,
  TERM_PANE,
  TEXT_PANE,
  backend,
  emitEvent,
  makeDirtySnapshot,
  makeSnapshot,
  requestWindowClose,
  resetBackend,
  withSplitTerminal,
  withTwoSessions,
} from './test/backend';

/** 스토어를 초기 상태로 되돌린다 (모듈 단위 싱글턴이라 테스트마다 필요). */
function resetStore() {
  useStore.setState({
    snapshot: null,
    ready: false,
    restored: false,
    editMode: false,
    op: null,
    sel: null,
    mergeSet: null,
    mergeVerdict: null,
    dragMerge: false,
    dragPos: null,
    ctx: null,
    palette: false,
    picker: null,
    newFile: null,
    newSession: false,
    settings: false,
    toast: null,
    fileDrop: false,
    confirm: null,
    resizeDraft: null,
    liveTitles: {},
    liveCwds: {},
    attention: {},
    renamingPane: null,
    renamingSession: null,
    sessionList: null,
    help: false,
    query: '',
  });
}

const paneEl = (id: string) => document.querySelector(`[data-pane="${id}"]`) as HTMLElement;

/** 부팅이 끝나 껍데기가 그려질 때까지 기다린다 (타이틀바의 앱 이름은 화면에 하나뿐). */
const waitForBoot = () => screen.findByText('Terminal++');

/** 편집 모드 + 줄 병합 조작을 켠 상태로 앱을 띄운다. */
async function renderInMergeMode() {
  render(<App />);
  await waitForBoot();

  act(() => {
    useStore.setState({ editMode: true, op: 'merge' });
  });
  await screen.findByText('⧉ 줄 병합 · 드래그');
}

/** 터미널 창에서 빈 블럭까지 끌어간다. */
async function dragAcross() {
  fireEvent.mouseDown(paneEl(TERM_PANE));
  fireEvent.mouseMove(paneEl(TERM_PANE), { clientX: 100, clientY: 100 });
  fireEvent.mouseEnter(paneEl(EMPTY_PANE));
  await waitFor(() => expect(backend.calls).toContain('layout_merge_check'));
}

beforeEach(() => {
  resetBackend();
  resetStore();
});

afterEach(cleanup);

describe('앱 껍데기', () => {
  it('부팅하면 디자인의 주요 영역이 나타난다', async () => {
    render(<App />);
    await waitForBoot();

    // 세션 이름은 위쪽 탭과 타이틀바(지금 세션) 양쪽에 나온다.
    expect(document.querySelector('.tab--active .tab__name')?.textContent).toBe('rterm · main');
    expect(document.querySelector('.titlebar__crumb-name')?.textContent).toBe('rterm · main');
    expect(screen.getByRole('tablist', { name: '세션' })).toBeInTheDocument();
    expect(screen.getByText('명령 팔레트 Ctrl+Shift+P')).toBeInTheDocument();
    // 세션 조작은 타이틀바에 있다 (예전 세션 헤더 줄).
    expect(screen.getByLabelText('레이아웃 편집')).toBeInTheDocument();
    expect(screen.getByLabelText('전체화면')).toBeInTheDocument();
    // 예전 사이드바 · 세션 헤더는 없다.
    expect(document.querySelector('.sidebar, .rail, .session-head')).toBeNull();
    // 상태바
    expect(screen.getByText(/창 1 · 빈 블럭 1 · grid 2×1/)).toBeInTheDocument();
  });

  it('빈 블럭은 터미널·파일 열기·새 파일 버튼을 보여 준다', async () => {
    render(<App />);
    await waitForBoot();

    expect(screen.getByText('▮ 터미널 열기')).toBeInTheDocument();
    expect(screen.getByText('◫ 파일 열기')).toBeInTheDocument();
    expect(screen.getByText('✚ 새 파일')).toBeInTheDocument();
    expect(screen.getByText('파일을 이 블럭으로 드래그해도 열립니다')).toBeInTheDocument();
  });

  it('빈 블럭의 새 파일 버튼이 만들기 창을 그 블럭에 대고 연다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByText('✚ 새 파일'));

    expect(screen.getByText('새 파일 만들기')).toBeInTheDocument();
    expect(useStore.getState().newFile).toEqual({ paneId: EMPTY_PANE });
  });

  it('Esc 는 만들기 창도 닫는다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByText('✚ 새 파일'));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(useStore.getState().newFile).toBeNull();
  });
});

describe('창 제목', () => {
  it('셸이 알려 준 제목이 창 머리글에 나타난다', async () => {
    render(<App />);
    await waitForBoot();

    const head = () => paneEl(TERM_PANE).querySelector('.pane__title')!;
    expect(head().textContent).toBe('pwsh · 새 터미널');

    act(() => lastTerminal().emitTitle('claude — rterm'));

    await waitFor(() => expect(head().textContent).toBe('claude — rterm'));
    // 툴팁도 같은 값을 보여 준다 (잘려도 마우스를 올려 전체를 볼 수 있게).
    expect(head().getAttribute('title')).toBe('claude — rterm');
  });
});

describe('새 세션', () => {
  /** 이름 묻는 창이 떠 있는가. */
  const nameInput = () => screen.getByLabelText('세션 이름') as HTMLInputElement;

  /** 새 세션이 만들어졌고 그 터미널이 세션을 가득 채우고 있는가. */
  const expectFullTerminalSession = async () => {
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(NEW_SESSION));
    expect(backend.calls).toContain('session_create');
    await waitFor(() => expect(paneEl(NEW_TERM_PANE)).toBeTruthy());
    expect(document.querySelector('.stage--full')).toBeTruthy();
    expect(paneEl(NEW_TERM_PANE).className).toContain('pane--full');
    // 빈 블럭 안내가 아니라 진짜 터미널이 서 있어야 한다.
    expect(screen.queryByText('▮ 터미널 열기')).toBeNull();
    expect(paneEl(NEW_TERM_PANE).querySelector('.term-body')).toBeTruthy();
    // 이름을 받고 나면 창은 사라진다.
    expect(screen.queryByText('새 세션', { selector: '.picker__title' })).toBeNull();
  };

  it('＋ 는 세션을 곧바로 만들지 않고 이름부터 묻는다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByLabelText('새 세션'));

    expect(screen.getByText('새 세션', { selector: '.picker__title' })).toBeInTheDocument();
    // 다음 기본 이름이 채워진 채로 뜬다 — 그대로 엔터를 쳐도 된다.
    expect(nameInput().value).toBe('새 세션 2');
    expect(backend.calls).not.toContain('session_create');
  });

  it('이름을 치고 엔터하면 그 이름으로 만들어진다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByLabelText('새 세션'));
    fireEvent.change(nameInput(), { target: { value: '배포 · stg' } });
    fireEvent.keyDown(nameInput(), { key: 'Enter' });

    await expectFullTerminalSession();
    // 앱 기본값(pwsh · 사용자 모드)이 채워진 채로 나간다.
    expect(backend.lastArgs('session_create')).toEqual({
      name: '배포 · stg',
      launch: { shell: 'pwsh', distro: null, elevated: false },
    });
    // 방금 띄운 터미널을 설정 모달이 곧바로 덮어 버리면 안 된다.
    expect(useStore.getState().settings).toBe(false);
    // 고른 창은 그 터미널이어야 Ctrl+Shift+F · Ctrl+휠 이 곧바로 듣는다.
    expect(useStore.getState().sel).toBe(NEW_TERM_PANE);
  });

  it('생성 버튼도 엔터와 같은 일을 한다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByLabelText('새 세션'));
    fireEvent.change(nameInput(), { target: { value: '  로그 보기  ' } });
    fireEvent.click(screen.getByText('생성'));

    await expectFullTerminalSession();
    expect(backend.lastArgs('session_create')).toMatchObject({ name: '로그 보기' });
  });

  it('한글 조합 중의 엔터는 만들기가 아니라 글자 확정이다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByLabelText('새 세션'));
    fireEvent.compositionStart(nameInput());
    fireEvent.change(nameInput(), { target: { value: '한' } });
    fireEvent.keyDown(nameInput(), { key: 'Enter' });

    expect(backend.calls).not.toContain('session_create');
    fireEvent.compositionEnd(nameInput());
    fireEvent.keyDown(nameInput(), { key: 'Enter' });
    await expectFullTerminalSession();
  });

  it('닫기는 취소 — 세션이 만들어지지 않는다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByLabelText('새 세션'));
    fireEvent.click(screen.getByText('닫기'));

    expect(useStore.getState().newSession).toBe(false);
    expect(backend.calls).not.toContain('session_create');
    expect(useStore.getState().snapshot?.activeId).not.toBe(NEW_SESSION);
  });

  it('이름이 비어 있으면 만들 수 없다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByLabelText('새 세션'));
    fireEvent.change(nameInput(), { target: { value: '   ' } });
    fireEvent.keyDown(nameInput(), { key: 'Enter' });

    expect(backend.calls).not.toContain('session_create');
    expect((screen.getByText('생성') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('세션 이름을 입력하세요')).toBeInTheDocument();
  });

  it('Esc 는 이름 묻는 창도 닫는다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(screen.getByLabelText('새 세션'));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(useStore.getState().newSession).toBe(false);
    expect(backend.calls).not.toContain('session_create');
  });

  it('Ctrl+B 는 탭을 타이틀바로 올린다 — 세션 · ＋ · 세션 목록이 그대로 있다', async () => {
    render(<App />);
    await waitForBoot();
    const titleTabs = () => document.querySelector('.titlebar .tabs--title') as HTMLElement | null;

    // 따로 한 줄이던 탭이 타이틀바 안으로 들어가고, 그 상태가 스냅샷에 남는다.
    // 예전에는 여기서 탭이 통째로 사라져 타이틀바에 지금 세션 하나만 남았다.
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    await waitFor(() => expect(document.querySelector('.tabs--row')).toBeNull());
    expect(backend.lastArgs('set_tabs_open')).toEqual({ open: false });
    expect(titleTabs()).toBeTruthy();
    // 지금 세션 크럼 자리를 탭이 대신한다.
    expect(document.querySelector('.titlebar__crumb')).toBeNull();

    // `＋` 는 탭 바로 뒤에 있다.
    fireEvent.click(within(titleTabs()!).getByLabelText('새 세션'));
    fireEvent.keyDown(nameInput(), { key: 'Enter' });
    await expectFullTerminalSession();
    await waitFor(() => expect(titleTabs()!.querySelectorAll('[role="tab"]')).toHaveLength(2));
    expect(titleTabs()!.querySelector('[aria-selected="true"]')?.textContent).toContain('새 세션 2');

    fireEvent.click(within(titleTabs()!).getByLabelText('세션 목록'));
    expect(screen.getByLabelText('세션 검색')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useStore.getState().sessionList).toBeNull();

    // 다시 Ctrl+B — 탭이 따로 한 줄로 돌아가고 타이틀바에는 지금 세션이 다시 선다.
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    await waitFor(() => expect(document.querySelector('.tabs--row')).toBeTruthy());
    expect(titleTabs()).toBeNull();
    expect(within(document.querySelector('.tabs--row') as HTMLElement).getByLabelText('새 세션')).toBeTruthy();
    expect(document.querySelector('.titlebar__crumb')).toBeTruthy();
  });

  it('사이드바를 접어 두었던 옛 스냅샷도 세션이 다 보인다 — 우클릭은 세션 메뉴', async () => {
    // Rust 는 옛 `sidebarOpen: false` 를 `tabsOpen: false` 로 읽는다.
    backend.snapshot = { ...withTwoSessions(), tabsOpen: false };
    render(<App />);
    await waitForBoot();

    const tabs = Array.from(document.querySelectorAll('.titlebar [role="tab"]'));
    expect(tabs.map((t) => t.getAttribute('data-session'))).toEqual(['ses_test', SECOND_SESSION]);
    expect(within(document.querySelector('.titlebar') as HTMLElement).getByLabelText('새 세션')).toBeTruthy();

    fireEvent.contextMenu(tabs[1], { clientX: 300, clientY: 20 });
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(SECOND_SESSION));
    expect(document.querySelector('.menu__title')?.textContent).toBe('api · 서버');
    expect(screen.getByText('탭을 따로 한 줄로 펼치기')).toBeInTheDocument();

    // 메뉴의 이름 바꾸기는 타이틀바의 탭 안에서 제자리로.
    fireEvent.click(screen.getByText('이름 바꾸기'));
    const input = within(document.querySelector('.titlebar') as HTMLElement).getByLabelText('세션 이름');
    fireEvent.change(input, { target: { value: '서버' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(backend.lastArgs('session_update')).toEqual({ sessionId: SECOND_SESSION, patch: { name: '서버' } }),
    );
  });

  it('탭을 따로 한 줄로 펼쳤을 때 타이틀바의 지금 세션을 우클릭해도 세션 메뉴가 뜬다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(document.querySelector('.titlebar__crumb') as HTMLElement, { clientX: 200, clientY: 20 });
    expect(document.querySelector('.menu__title')?.textContent).toBe('rterm · main');
    for (const label of ['새 세션…', '설정…', '이름 바꾸기', '세션 복제', '탭을 타이틀바로 올리기', '세션 삭제']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByText('새 세션…'));
    expect(useStore.getState().newSession).toBe(true);
  });

  it('Ctrl+Shift+T 는 터미널 안에서도 이름 묻는 창을 연다', async () => {
    render(<App />);
    await waitForBoot();

    // 터미널에 포커스가 있어도 앱이 가져가는 조합이다.
    // (진짜 xterm 은 `.term-body` 안에 숨은 textarea 를 두고 거기서 키를 받는다.)
    const hidden = document.createElement('textarea');
    paneEl(TERM_PANE).querySelector('.term-body')!.appendChild(hidden);
    hidden.focus();
    expect(terminalFocused()).toBe(true);

    fireEvent.keyDown(window, { key: 'T', ctrlKey: true, shiftKey: true });

    fireEvent.keyDown(nameInput(), { key: 'Enter' });
    await expectFullTerminalSession();
  });
});

describe('나눈 자리에서 여는 터미널', () => {
  /** 터미널 창을 우클릭해 위·아래로 나눈다. */
  async function splitTheTerminal() {
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(paneEl(TERM_PANE));
    fireEvent.click(screen.getByText('위·아래로 분할'));

    await waitFor(() => expect(paneEl(SPLIT_PANE)).toBeTruthy());
  }

  /** 갓 생긴 빈 블럭의 "터미널 열기". */
  const openTerminalThere = () =>
    fireEvent.click(within(paneEl(SPLIT_PANE)).getByText('▮ 터미널 열기'));

  const hint = () =>
    within(paneEl(SPLIT_PANE)).queryByText(/터미널은 나눠 준 터미널\(pwsh\)의 폴더에서 시작합니다/);

  it('나눠 준 터미널의 폴더에서 시작하고, 무엇이 일어날지 미리 알려 준다', async () => {
    await splitTheTerminal();

    expect(hint()).toHaveTextContent(`터미널은 나눠 준 터미널(pwsh)의 폴더에서 시작합니다 · ${TERM_CWD}`);

    openTerminalThere();

    // 어느 폴더에서 뜰지는 Rust 가 정한다 — 화면은 어느 블럭인지만 보낸다.
    await waitFor(() =>
      expect(backend.lastArgs('pane_open_terminal')).toEqual({ sessionId: 'ses_test', paneId: SPLIT_PANE }),
    );
    expect(await screen.findByText(`나눠 준 터미널 폴더에서 시작 · ${TERM_CWD}`)).toBeInTheDocument();
  });

  it('그 사이 다른 일이 있어도 잊지 않는다 — 기억은 스냅샷에 있다', async () => {
    await splitTheTerminal();

    // 경계를 끌어 크기를 바꾸는 것처럼 스냅샷이 갈아 끼워지는 일. 예전에는 여기서 잊었다.
    act(() => useStore.getState().apply(structuredClone(backend.snapshot)));
    expect(hint()).toBeInTheDocument();

    openTerminalThere();
    expect(await screen.findByText(`나눠 준 터미널 폴더에서 시작 · ${TERM_CWD}`)).toBeInTheDocument();
  });

  it('나눠 준 터미널이 그새 폴더를 옮겼으면 바뀐 폴더에서 시작한다', async () => {
    await splitTheTerminal();

    // 셸이 알려 준 새 폴더가 스냅샷에 실려 온다 (`cd` 뒤의 갱신).
    const moved = withSplitTerminal();
    moved.sessions[0].panes[0].cwd = 'C:/work/rterm/docs';
    backend.snapshot = moved;
    act(() => useStore.setState({ snapshot: moved }));
    expect(hint()).toHaveTextContent('C:/work/rterm/docs');

    openTerminalThere();

    expect(await screen.findByText('나눠 준 터미널 폴더에서 시작 · C:/work/rterm/docs')).toBeInTheDocument();
  });

  it('터미널을 나눈 블럭이 아니면 아무것도 약속하지 않는다', async () => {
    render(<App />);
    await waitForBoot();
    expect(within(paneEl(EMPTY_PANE)).getByText('파일을 이 블럭으로 드래그해도 열립니다')).toBeInTheDocument();
  });
});

describe('탐색기로 열기', () => {
  /** 터미널 창의 우클릭 메뉴 항목들. */
  const menuLabels = () =>
    Array.from(document.querySelectorAll('.menu__label')).map((el) => el.textContent);

  it('터미널 메뉴 맨 아래에서 그 터미널의 폴더를 연다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(paneEl(TERM_PANE));
    // 맨 아래에 있어야 한다 — 늘 같은 자리라 눈으로 찾지 않고 누를 수 있다.
    expect(menuLabels().at(-1)).toBe('탐색기로 열기');

    fireEvent.click(screen.getByText('탐색기로 열기'));

    await waitFor(() => expect(backend.lastArgs('pane_reveal_cwd')).toEqual({ paneId: TERM_PANE }));
    // 어느 폴더를 열었는지 눈으로 확인할 수 있어야 한다.
    expect(await screen.findByText(`탐색기 · ${TERM_CWD}`)).toBeInTheDocument();
  });

  it('빈 블럭에는 나오지 않는다 — 열어 줄 폴더가 없다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(paneEl(EMPTY_PANE));
    expect(menuLabels()).not.toContain('탐색기로 열기');
  });
});

describe('병합 드래그', () => {
  it('드래그하면 Rust 판정을 물어보고 시각적 표현이 함께 나타난다', async () => {
    // 이 시나리오는 통과하는 조합.
    backend.verdict = {
      status: 'ok',
      keepId: TERM_PANE,
      r: 1,
      c: 1,
      rs: 1,
      cs: 2,
      axis: 'row',
      count: 2,
    };
    backend.mergeError = null;

    await renderInMergeMode();
    await dragAcross();

    // ① 두 창 모두 강조 ② 합집합 오버레이 ③ 커서 배지 ④ 비대상 감쇠 없음(전부 대상)
    expect(paneEl(TERM_PANE).className).toContain('pane--marked');
    expect(paneEl(EMPTY_PANE).className).toContain('pane--marked');
    expect(document.querySelector('.merge-overlay')).toBeTruthy();
    expect(document.querySelector('.merge-overlay--bad')).toBeNull();
    expect(screen.getByText('2개 창 병합')).toBeInTheDocument();
    expect(screen.getByText('2개 창을 하나로')).toBeInTheDocument();
  });

  it('놓으면 병합되어 남은 창이 확장된다', async () => {
    backend.verdict = {
      status: 'ok',
      keepId: TERM_PANE,
      r: 1,
      c: 1,
      rs: 1,
      cs: 2,
      axis: 'row',
      count: 2,
    };
    backend.mergeError = null;

    await renderInMergeMode();
    await dragAcross();

    fireEvent.mouseUp(window);

    await waitFor(() => expect(screen.getByText('가로줄 2개 창 병합')).toBeInTheDocument());
    // 빈 블럭은 사라지고 터미널만 남는다.
    expect(paneEl(EMPTY_PANE)).toBeNull();
    expect(paneEl(TERM_PANE)).toBeTruthy();
    expect(document.querySelector('.merge-overlay')).toBeNull();
  });

  it('프로그램이 열린 창이 둘이면 놓기 전에 불가 표시가 뜬다', async () => {
    // 기본 시나리오 = tooManyPrograms 거부.
    await renderInMergeMode();
    await dragAcross();

    await waitFor(() => expect(document.querySelector('.merge-overlay--bad')).toBeTruthy());
    expect(screen.getByText('병합 불가 · 열린 창 2개')).toBeInTheDocument();
    expect(
      screen.getByText('프로그램이 열린 창은 하나만 병합할 수 있습니다'),
    ).toBeInTheDocument();
  });

  it('차단되면 토스트로 사유만 알리고 레이아웃은 그대로 둔다', async () => {
    await renderInMergeMode();
    await dragAcross();

    fireEvent.mouseUp(window);

    await waitFor(() => {
      const toast = document.querySelector('.toast');
      expect(toast?.textContent).toBe('프로그램이 열린 창은 하나만 병합할 수 있습니다');
    });

    // 두 창 모두 그대로 남아 있어야 한다.
    expect(paneEl(TERM_PANE)).toBeTruthy();
    expect(paneEl(EMPTY_PANE)).toBeTruthy();
    const grid = useStore.getState().snapshot?.sessions[0].grid;
    expect([grid?.cols, grid?.rows]).toEqual([2, 1]);
  });

  it('한 창에서 끝난 드래그는 조용히 취소된다', async () => {
    await renderInMergeMode();

    fireEvent.mouseDown(paneEl(TERM_PANE));
    fireEvent.mouseUp(window);

    await waitFor(() => expect(useStore.getState().dragMerge).toBe(false));
    expect(document.querySelector('.toast')).toBeNull();
    expect(backend.calls).not.toContain('layout_merge');
  });
});

describe('고른 창 표시', () => {
  const selected = () => Array.from(document.querySelectorAll('.pane--selected'));

  it('평소 모드에서 고른 창에 표시가 붙는다 — 저장·확대·전체화면이 그 창에 작동한다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.mouseDown(paneEl(TERM_PANE));

    expect(selected()).toEqual([paneEl(TERM_PANE)]);
  });

  it('편집 모드에서는 편집 표시(pane--marked)에 자리를 내준다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => {
      useStore.setState({ editMode: true, sel: TERM_PANE });
    });

    expect(selected()).toEqual([]);
    expect(paneEl(TERM_PANE)).toHaveClass('pane--marked');
  });
});

describe('분할', () => {
  it('편집 툴바의 분할 버튼은 선택한 창에 대해 동작한다', async () => {
    render(<App />);
    await waitForBoot();

    act(() => {
      useStore.setState({ editMode: true, sel: TERM_PANE });
    });

    fireEvent.click(await screen.findByText('⬌ 좌·우 분할'));

    await waitFor(() => expect(backend.calls).toContain('layout_split'));
  });

  it('선택한 창이 없으면 분할 버튼이 비활성이다', async () => {
    render(<App />);
    await waitForBoot();

    act(() => {
      useStore.setState({ editMode: true, sel: null });
    });

    const button = (await screen.findByText('⬌ 좌·우 분할')) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('없음 — 창 클릭')).toBeInTheDocument();
  });
});

describe('전체화면', () => {
  /** 터미널 창의 제목줄에 있는 전체화면 토글. */
  const fullButton = () =>
    within(paneEl(TERM_PANE)).getByTitle(/전체화면|창 모드로/) as HTMLButtonElement;

  it('전체화면으로 바꾸면 그 창만 세션 영역을 채운다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(fullButton());

    // 빈 블럭은 그 뒤에 숨고 터미널만 보인다 — 지우지 않으므로 돌아오면 그대로 살아 있다.
    await waitFor(() => expect(paneEl(EMPTY_PANE)).toHaveClass('pane--behind'));
    expect(backend.lastArgs('pane_set_full')).toMatchObject({
      sessionId: 'ses_test',
      paneId: TERM_PANE,
    });
    // 테두리가 두 겹으로 보이지 않도록 판 여백과 창 테두리를 걷어내는 표시.
    expect(document.querySelector('.stage--full')).toBeTruthy();
    expect(paneEl(TERM_PANE).className).toContain('pane--full');
    // 격자 자체는 그대로 남아 있어 창 모드로 돌아오면 배치가 살아난다.
    const grid = useStore.getState().snapshot?.sessions[0].grid;
    expect([grid?.cols, grid?.rows]).toEqual([2, 1]);
  });

  it('Ctrl+Shift+F 로 창 모드로 돌아온다 — 터미널을 가득 채운 뒤에도', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(fullButton());
    await waitFor(() => expect(paneEl(EMPTY_PANE)).toHaveClass('pane--behind'));

    fireEvent.keyDown(window, { key: 'F', ctrlKey: true, shiftKey: true });

    await waitFor(() => expect(paneEl(EMPTY_PANE)).not.toHaveClass('pane--behind'));
    expect(backend.lastArgs('pane_set_full')).toMatchObject({ paneId: null });
    expect(document.querySelector('.stage--full')).toBeNull();
  });

  it('타이틀바 버튼도 같은 토글이다 — 전체화면에서도 남아 창 모드로 돌아가는 길이 된다', async () => {
    render(<App />);
    await waitForBoot();

    // 창이 하나뿐이면 고르지 않아도 그 창이 대상이 된다.
    fireEvent.click(screen.getByLabelText('전체화면'));
    await waitFor(() => expect(backend.lastArgs('pane_set_full')).toMatchObject({ paneId: TERM_PANE }));

    // 버튼은 그대로 남아 '창 모드' 로 바뀐다.
    fireEvent.click(await screen.findByLabelText('창 모드'));
    await waitFor(() => expect(backend.lastArgs('pane_set_full')).toMatchObject({ paneId: null }));
    await waitFor(() => expect(screen.getByLabelText('전체화면')).toBeInTheDocument());
  });

  it('Ctrl+E 로 레이아웃 편집을 켜면 격자가 보이도록 창 모드로 돌아간다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(fullButton());
    await waitFor(() => expect(paneEl(EMPTY_PANE)).toHaveClass('pane--behind'));

    // 전체화면이어도 단축키는 그대로 듣는다.
    fireEvent.keyDown(window, { key: 'e', ctrlKey: true });

    await waitFor(() => expect(backend.lastArgs('pane_set_full')).toMatchObject({ paneId: null }));
    expect(paneEl(EMPTY_PANE)).not.toHaveClass('pane--behind');
    expect(useStore.getState().editMode).toBe(true);
  });

  it('뒤에 숨은 터미널은 떼었다 다시 붙지 않는다 — 셸 화면이 그대로 산다', async () => {
    // 터미널 두 개가 나란히 있는 세션.
    const two = makeSnapshot();
    two.sessions[0].panes[1] = { ...two.sessions[0].panes[1], kind: 'term', title: 'pwsh · 새 터미널', alive: true };
    backend.snapshot = two;
    render(<App />);
    await waitForBoot();
    await waitFor(() => expect(backend.calls.filter((c) => c === 'pty_open')).toHaveLength(2));

    fireEvent.click(fullButton());
    await waitFor(() => expect(paneEl(EMPTY_PANE)).toHaveClass('pane--behind'));
    fireEvent.click(fullButton());
    await waitFor(() => expect(paneEl(EMPTY_PANE)).not.toHaveClass('pane--behind'));

    // 예전에는 전체화면을 오갈 때마다 숨은 터미널이 pty_detach → pty_open 으로 화면을 다시 받았다.
    expect(backend.calls.filter((c) => c === 'pty_detach')).toHaveLength(0);
    expect(backend.calls.filter((c) => c === 'pty_open')).toHaveLength(2);
  });
});

describe('저장하지 않은 변경', () => {
  /** 두 번째 칸이 편집 중인 notes.txt 인 상태로 띄운다. */
  async function renderWithDirtyFile() {
    backend.snapshot = makeDirtySnapshot();
    render(<App />);
    await waitForBoot();
    return within(paneEl(TEXT_PANE)).getByTitle('닫기 · 빈 블럭으로');
  }

  it('닫으려 하면 저장·버리기·취소를 묻는다', async () => {
    const closeButton = await renderWithDirtyFile();
    fireEvent.click(closeButton);

    expect(await screen.findByText('저장하지 않은 변경이 있습니다')).toBeInTheDocument();
    expect(screen.getByText('notes.txt 의 변경 내용을 저장할까요?')).toBeInTheDocument();
    expect(screen.getByText('저장 후 닫기')).toBeInTheDocument();
    expect(screen.getByText('저장하지 않고 닫기')).toBeInTheDocument();
    expect(screen.getByText('취소')).toBeInTheDocument();

    // 물어보는 동안에는 아직 아무것도 하지 않는다.
    expect(backend.calls).not.toContain('pane_close');
    expect(backend.calls).not.toContain('pane_save');
  });

  it('취소하면 창이 그대로 남는다', async () => {
    const closeButton = await renderWithDirtyFile();
    fireEvent.click(closeButton);
    fireEvent.click(await screen.findByText('취소'));

    await waitFor(() => expect(screen.queryByText('저장하지 않은 변경이 있습니다')).toBeNull());
    expect(backend.calls).not.toContain('pane_close');
    expect(paneEl(TEXT_PANE)).toBeTruthy();
  });

  it('Esc 도 취소로 동작한다', async () => {
    const closeButton = await renderWithDirtyFile();
    fireEvent.click(closeButton);
    await screen.findByText('저장하지 않은 변경이 있습니다');

    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByText('저장하지 않은 변경이 있습니다')).toBeNull());
    expect(backend.calls).not.toContain('pane_close');
  });

  it('저장하지 않고 닫으면 저장 없이 닫힌다', async () => {
    const closeButton = await renderWithDirtyFile();
    fireEvent.click(closeButton);
    fireEvent.click(await screen.findByText('저장하지 않고 닫기'));

    await waitFor(() => expect(backend.calls).toContain('pane_close'));
    expect(backend.calls).not.toContain('pane_save');
  });

  it('저장 후 닫으면 저장이 먼저 일어난다', async () => {
    const closeButton = await renderWithDirtyFile();
    fireEvent.click(closeButton);
    fireEvent.click(await screen.findByText('저장 후 닫기'));

    await waitFor(() => expect(backend.calls).toContain('pane_close'));
    expect(backend.calls.indexOf('pane_save')).toBeGreaterThan(-1);
    expect(backend.calls.indexOf('pane_save')).toBeLessThan(backend.calls.indexOf('pane_close'));
  });

  it('변경이 없는 창은 묻지 않고 바로 닫는다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.click(within(paneEl(TERM_PANE)).getByTitle('닫기 · 빈 블럭으로'));

    await waitFor(() => expect(backend.calls).toContain('pane_close'));
    expect(screen.queryByText('저장하지 않은 변경이 있습니다')).toBeNull();
  });
});

describe('앱 종료 가로채기', () => {
  it('편집 중인 파일이 있으면 종료를 막고 물어본다', async () => {
    backend.snapshot = makeDirtySnapshot();
    render(<App />);
    await waitForBoot();

    act(() => requestWindowClose());

    expect(backend.closePrevented).toBe(true);
    expect(await screen.findByText('저장하지 않은 변경이 있습니다')).toBeInTheDocument();
    expect(screen.getByText('notes.txt 의 변경 내용을 저장하고 종료할까요?')).toBeInTheDocument();
    expect(screen.getByText('저장 후 종료')).toBeInTheDocument();
    expect(screen.getByText('저장하지 않고 종료')).toBeInTheDocument();
    expect(backend.destroyed).toBe(false);
  });

  it('취소하면 종료되지 않는다', async () => {
    backend.snapshot = makeDirtySnapshot();
    render(<App />);
    await waitForBoot();

    act(() => requestWindowClose());
    fireEvent.click(await screen.findByText('취소'));

    await waitFor(() => expect(screen.queryByText('저장하지 않은 변경이 있습니다')).toBeNull());
    expect(backend.destroyed).toBe(false);
  });

  it('저장 후 종료하면 저장하고 나서 창을 없앤다', async () => {
    backend.snapshot = makeDirtySnapshot();
    render(<App />);
    await waitForBoot();

    act(() => requestWindowClose());
    fireEvent.click(await screen.findByText('저장 후 종료'));

    await waitFor(() => expect(backend.destroyed).toBe(true));
    expect(backend.calls).toContain('pane_save');
  });

  it('저장하지 않고 종료하면 곧바로 창을 없앤다', async () => {
    backend.snapshot = makeDirtySnapshot();
    render(<App />);
    await waitForBoot();

    act(() => requestWindowClose());
    fireEvent.click(await screen.findByText('저장하지 않고 종료'));

    await waitFor(() => expect(backend.destroyed).toBe(true));
    expect(backend.calls).not.toContain('pane_save');
  });

  it('편집 중인 파일이 없으면 그대로 닫히게 둔다', async () => {
    render(<App />);
    await waitForBoot();

    act(() => requestWindowClose());

    expect(backend.closePrevented).toBe(false);
    expect(screen.queryByText('저장하지 않은 변경이 있습니다')).toBeNull();
  });
});

describe('창 경계 크기 조절', () => {
  /** jsdom 은 레이아웃을 계산하지 않으므로 그리드 폭을 직접 알려 준다. */
  function stubGridWidth(width: number) {
    const grid = document.querySelector('.grid') as HTMLElement;
    grid.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: width, bottom: 600, width, height: 600, x: 0, y: 0 }) as DOMRect;
    return grid;
  }

  const handles = () => document.querySelectorAll('.resize-handle');
  const weightCalls = () => backend.calls.filter((c) => c === 'layout_set_weights');

  it('편집 모드에서만 손잡이가 나온다', async () => {
    render(<App />);
    await waitForBoot();

    expect(handles()).toHaveLength(0);

    act(() => {
      useStore.setState({ editMode: true });
    });

    // 2열 1행 배치 → 세로 경계 하나.
    expect(handles()).toHaveLength(1);
    expect(document.querySelector('.resize-handle--col')).toBeTruthy();
    expect(document.querySelector('.resize-handle--row')).toBeNull();
  });

  it('병합 드래그 중에는 손잡이를 감춘다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => {
      useStore.setState({ editMode: true, op: 'merge', dragMerge: true, mergeSet: [TERM_PANE] });
    });

    expect(handles()).toHaveLength(0);
  });

  it('끄는 동안 화면이 먼저 따라오고, 놓을 때 한 번 저장한다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => {
      useStore.setState({ editMode: true });
    });

    // 여백 8px 을 빼면 트랙이 쓰는 폭이 정확히 1000px.
    const grid = stubGridWidth(1008);
    const handle = document.querySelector('.resize-handle--col')!;

    fireEvent.mouseDown(handle, { clientX: 500 });
    fireEvent.mouseMove(window, { clientX: 600 });

    // 손을 떼기 전에는 화면만 바뀐다.
    const draft = useStore.getState().resizeDraft;
    expect(draft?.axis).toBe('col');
    expect(draft?.weights[0]).toBeCloseTo(1.2);
    expect(draft?.weights[1]).toBeCloseTo(0.8);
    expect(grid.style.gridTemplateColumns).toContain('1.2fr');
    expect(weightCalls()).toHaveLength(0);

    fireEvent.mouseUp(window);

    await waitFor(() => expect(weightCalls()).toHaveLength(1));
    const sent = backend.lastArgs('layout_set_weights');
    expect(sent?.axis).toBe('col');
    expect((sent?.weights as number[])[0]).toBeCloseTo(1.2);
    await waitFor(() => expect(useStore.getState().resizeDraft).toBeNull());
  });

  it('놓은 뒤 저장이 돌아오기 전에는 끈 크기를 그대로 둔다 — 한 프레임 되돌아가지 않게', async () => {
    render(<App />);
    await waitForBoot();
    act(() => {
      useStore.setState({ editMode: true });
    });
    const grid = stubGridWidth(1008);

    fireEvent.mouseDown(document.querySelector('.resize-handle--col')!, { clientX: 500 });
    fireEvent.mouseMove(window, { clientX: 600 });
    fireEvent.mouseUp(window);

    // 놓은 그 순간 — 아직 Rust 의 답이 오지 않았다. 예전에는 여기서 초안을 걷어 옛 크기로 튀었다.
    expect(useStore.getState().resizeDraft).not.toBeNull();
    expect(grid.style.gridTemplateColumns).toContain('1.2fr');
    await waitFor(() => expect(useStore.getState().resizeDraft).toBeNull());
  });

  it('경계를 끝까지 밀어도 반대쪽 창이 사라지지 않는다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => {
      useStore.setState({ editMode: true });
    });
    stubGridWidth(1008);

    fireEvent.mouseDown(document.querySelector('.resize-handle--col')!, { clientX: 500 });
    fireEvent.mouseMove(window, { clientX: 99999 });

    const weights = useStore.getState().resizeDraft!.weights;
    expect(weights[1]).toBeGreaterThan(0);
    expect(weights[0] + weights[1]).toBeCloseTo(2);
  });

  it('손잡이를 눌러도 창이 선택되거나 병합이 시작되지 않는다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => {
      useStore.setState({ editMode: true, op: 'merge', sel: null });
    });
    stubGridWidth(1008);

    fireEvent.mouseDown(document.querySelector('.resize-handle--col')!, { clientX: 500 });

    expect(useStore.getState().dragMerge).toBe(false);
    expect(useStore.getState().sel).toBeNull();
  });
});

describe('분할 미리보기', () => {
  it('우클릭 메뉴의 분할 항목에 올리면 그 창 위에 새로 생길 칸이 보인다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(paneEl(TERM_PANE));
    const item = screen.getByText('위·아래로 분할').closest('button')!;

    fireEvent.mouseEnter(item);
    expect(paneEl(TERM_PANE).querySelector('.split-preview--topBottom')).toBeTruthy();
    expect(paneEl(EMPTY_PANE).querySelector('.split-preview')).toBeNull();

    fireEvent.mouseLeave(item);
    expect(paneEl(TERM_PANE).querySelector('.split-preview')).toBeNull();

    // 누르면 메뉴가 닫히며 미리보기도 함께 걷힌다.
    fireEvent.mouseEnter(screen.getByText('좌·우로 분할').closest('button')!);
    fireEvent.click(screen.getByText('좌·우로 분할'));
    await waitFor(() => expect(backend.calls).toContain('layout_split'));
    expect(document.querySelector('.split-preview')).toBeNull();
  });
});

describe('AI 를 대신 다시 띄울 때', () => {
  it('그 창 제목줄이 이어 붙이는 중이라고 잠깐 알려 준다', async () => {
    backend.spawn = { restored: '', banner: '', attached: false, resumed: 'claude' };
    render(<App />);
    await waitForBoot();

    expect(await within(paneEl(TERM_PANE)).findByText('↻ claude 이어가는 중')).toBeInTheDocument();
  });
});

describe('창 제목줄 — 지금 폴더 · 사용자 제목 · 숨김', () => {
  const main = () => paneEl(TERM_PANE).querySelector('.pane__title-main') as HTMLElement;

  it('셸이 폴더를 알려 주면 제목줄이 그 폴더를 보여 준다 — 홈은 ~ 로, 마지막 폴더는 굵게', async () => {
    render(<App />);
    await waitForBoot();

    act(() => emitEvent('pty://cwd', { paneId: TERM_PANE, cwd: 'C:/Users/tester/work/rterm' }));

    await waitFor(() => expect(main().textContent).toBe('~/work/rterm'));
    expect(main().querySelector('.pane__leaf')?.textContent).toBe('rterm');
    expect(paneEl(TERM_PANE).querySelector('.pane__title')?.getAttribute('title')).toBe(
      'C:/Users/tester/work/rterm',
    );

    // 셸 제목은 폴더가 말하지 않는 것이 있을 때만 흐리게 덧붙는다.
    act(() => lastTerminal().emitTitle('✳ 테스트 고치는 중'));
    await waitFor(() =>
      expect(paneEl(TERM_PANE).querySelector('.pane__sub')?.textContent).toBe('✳ 테스트 고치는 중'),
    );
  });

  it('우클릭 메뉴의 제목 바꾸기 — 제자리에서 고치고 엔터로 확정한다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(paneEl(TERM_PANE));
    fireEvent.click(screen.getByText('제목 바꾸기…'));
    const input = within(paneEl(TERM_PANE)).getByLabelText('창 제목') as HTMLInputElement;
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: 'API 서버' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() =>
      expect(backend.lastArgs('pane_set_custom_title')).toMatchObject({ paneId: TERM_PANE, title: 'API 서버' }),
    );
    await waitFor(() => expect(main().textContent).toBe('API 서버'));
  });

  it('비운 채 확정하면 기본 표시로 돌아간다 · Esc 는 아무것도 바꾸지 않는다', async () => {
    const snap = makeSnapshot();
    snap.sessions[0].panes[0].customTitle = '빌드';
    backend.snapshot = snap;
    render(<App />);
    await waitForBoot();

    act(() => useStore.getState().startRenamePane(TERM_PANE));
    let input = within(paneEl(TERM_PANE)).getByLabelText('창 제목');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(backend.calls).not.toContain('pane_set_custom_title');
    expect(main().textContent).toBe('빌드');

    act(() => useStore.getState().startRenamePane(TERM_PANE));
    input = within(paneEl(TERM_PANE)).getByLabelText('창 제목');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(backend.lastArgs('pane_set_custom_title')).toMatchObject({ paneId: TERM_PANE, title: null }),
    );
    await waitFor(() => expect(main().textContent).toBe('pwsh · 새 터미널'));
  });

  it('제목줄을 숨기면 테두리만 남고, 메뉴에서 다시 켠다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(paneEl(TERM_PANE));
    fireEvent.click(screen.getByText('제목줄 숨기기'));

    await waitFor(() => expect(paneEl(TERM_PANE).querySelector('.pane__head')).toBeNull());
    expect(paneEl(TERM_PANE)).toHaveClass('pane--headless');
    expect(backend.lastArgs('pane_set_header_hidden')).toMatchObject({ paneId: TERM_PANE, hidden: true });

    // 고른 창 표시는 테두리로 옮겨 간다.
    fireEvent.mouseDown(paneEl(TERM_PANE));
    expect(paneEl(TERM_PANE)).toHaveClass('pane--selected');

    fireEvent.contextMenu(paneEl(TERM_PANE));
    fireEvent.click(screen.getByText('제목줄 보이기'));
    await waitFor(() => expect(paneEl(TERM_PANE).querySelector('.pane__head')).toBeTruthy());
  });

  it('숨긴 창에서 제목 바꾸기를 고르면 제목줄을 다시 켜고 고친다', async () => {
    const snap = makeSnapshot();
    snap.sessions[0].panes[0].headerHidden = true;
    backend.snapshot = snap;
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(paneEl(TERM_PANE));
    fireEvent.click(screen.getByText('제목 바꾸기…'));

    await waitFor(() => expect(within(paneEl(TERM_PANE)).getByLabelText('창 제목')).toBeInTheDocument());
    expect(backend.lastArgs('pane_set_header_hidden')).toMatchObject({ hidden: false });
  });
});

describe('키보드로 옮겨 다니기', () => {
  it('Alt+방향키로 옆 창을 고른다 — 터미널 안에서도', async () => {
    render(<App />);
    await waitForBoot();
    act(() => useStore.setState({ sel: TERM_PANE }));

    // 터미널이 포커스를 쥐고 있어도 앱이 가져가는 조합이다.
    const hidden = document.createElement('textarea');
    paneEl(TERM_PANE).querySelector('.term-body')!.appendChild(hidden);
    hidden.focus();

    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
    expect(useStore.getState().sel).toBe(EMPTY_PANE);
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
    expect(useStore.getState().sel).toBe(EMPTY_PANE);
    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
    expect(useStore.getState().sel).toBe(TERM_PANE);

    // AltGr(Ctrl+Alt)는 그 자판의 문자 입력이라 넘긴다.
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true, ctrlKey: true });
    expect(useStore.getState().sel).toBe(TERM_PANE);
  });

  it('Ctrl+Tab · Ctrl+Shift+Tab 으로 세션을 오간다 — 끝에서는 돌아 나온다', async () => {
    backend.snapshot = withTwoSessions();
    render(<App />);
    await waitForBoot();

    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(SECOND_SESSION));
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe('ses_test'));
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(SECOND_SESSION));
  });
});

describe('보지 않는 세션의 알림', () => {
  it('다른 세션 터미널의 벨은 그 탭에 점을 찍고, 그 세션으로 가면 지운다', async () => {
    backend.snapshot = withTwoSessions();
    render(<App />);
    await waitForBoot();

    const tab = () => document.querySelector(`[data-session="${SECOND_SESSION}"]`) as HTMLElement;
    act(() => emitEvent('pty://bell', { paneId: SECOND_TERM_PANE }));
    await waitFor(() => expect(tab().querySelector('.tab__alert')).toBeTruthy());
    // 타이틀바에도 — 탭 줄을 숨겨 두었을 때의 유일한 표시다.
    expect(document.querySelector('.titlebar__crumb .tab__alert')).toBeTruthy();

    // 지금 보고 있는 세션의 벨은 화면이 직접 알리므로 점을 찍지 않는다.
    act(() => emitEvent('pty://bell', { paneId: TERM_PANE }));
    expect(useStore.getState().attention.ses_test).toBeUndefined();

    fireEvent.mouseDown(tab(), { button: 0 });
    fireEvent.mouseUp(window);
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(SECOND_SESSION));
    expect(tab().querySelector('.tab__alert')).toBeNull();
  });
});

describe('OS 에서 파일 끌어오기', () => {
  /** 창 격자(.stage)가 화면의 (0,40)~(800,560) 을 차지한다고 친다 — 위는 탭 줄 · 타이틀바. */
  function fakeStage() {
    const stage = document.querySelector('.stage') as HTMLElement;
    stage.getBoundingClientRect = () =>
      ({ left: 0, top: 40, right: 800, bottom: 560, width: 800, height: 520, x: 0, y: 40 }) as DOMRect;
  }
  const drag = (payload: Record<string, unknown>) => act(() => dragDrop.handler?.({ payload }));
  const overlay = () => document.querySelector('.drop-overlay');

  async function boot() {
    render(<App />);
    await waitForBoot();
    fakeStage();
  }

  it('터미널 위로 끌어오면 안내가 뜨고, 격자 밖(탭 줄 · 타이틀바)으로 빠져나가면 걷힌다', async () => {
    await boot();
    drag({ type: 'enter', paths: ['C:/docs/a.md'], position: { x: 300, y: 300 } });
    expect(overlay()).toBeTruthy();
    drag({ type: 'over', position: { x: 300, y: 200 } });
    expect(overlay()).toBeTruthy();

    // 위쪽으로 빠져나간다 — 같은 웹뷰 안이라 leave 는 오지 않는다.
    drag({ type: 'over', position: { x: 300, y: 20 } });
    expect(overlay()).toBeNull();

    // 다시 들어오면 다시 뜬다.
    drag({ type: 'over', position: { x: 300, y: 200 } });
    expect(overlay()).toBeTruthy();
  });

  it('Esc 로 그만두면(leave) 걷히고 · 웹뷰가 키를 받고 있으면 Esc 키로도 걷힌다', async () => {
    await boot();
    drag({ type: 'over', position: { x: 300, y: 300 } });
    expect(overlay()).toBeTruthy();
    drag({ type: 'leave' });
    expect(overlay()).toBeNull();

    drag({ type: 'over', position: { x: 300, y: 300 } });
    expect(overlay()).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    expect(overlay()).toBeNull();
  });

  it('leave 를 놓쳐도 over 가 끊기면 걷힌다', async () => {
    await boot();
    vi.useFakeTimers();
    try {
      drag({ type: 'over', position: { x: 300, y: 300 } });
      expect(overlay()).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(DROP_IDLE_MS);
      });
      expect(overlay()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('놓으면 걷히고 놓은 자리의 빈 블럭에 연다', async () => {
    await boot();
    // jsdom 은 배치를 하지 않는다 — 놓은 자리 아래가 빈 블럭이라고 친다.
    const had = document.elementFromPoint;
    document.elementFromPoint = () => paneEl(EMPTY_PANE);
    try {
      drag({ type: 'over', position: { x: 300, y: 300 } });
      drag({ type: 'drop', paths: ['C:/docs/a.md'], position: { x: 300, y: 300 } });
      expect(overlay()).toBeNull();
      await waitFor(() =>
        expect(backend.lastArgs('pane_open_file')).toMatchObject({ paneId: EMPTY_PANE, path: 'C:/docs/a.md' }),
      );
    } finally {
      document.elementFromPoint = had;
    }
  });
});
