/**
 * 터미널 종류 고르기 · 관리자/사용자 모드 · 기본값 — 화면 배선.
 *
 * 무엇이 뜰지(셸 · 권한 · 폴더)는 Rust 가 정하고 Rust 테스트가 지킨다. 여기서 보는 것은
 * - 고른 것이 명령에 그대로 실려 나가는지,
 * - 관리자 창은 처음 한 번 위험을 알리고, 도구가 없으면 까닭을 보여 주는지,
 * - 앱을 다시 켜서 셸 없이 기다리는(`held`) 관리자 창을 버튼으로 다시 여는지,
 * - 한 세션 안에서 관리자 창과 사용자 창이 함께 서는지다.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => {}) }),
}));
vi.mock('@tauri-apps/api/event', async () => {
  const { fakeListen } = await import('./test/backend');
  return { listen: fakeListen };
});
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: () => Promise.resolve(null) }));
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
import { useStore } from './state/store';
import type { Snapshot } from './state/types';
import {
  EMPTY_PANE,
  NEW_TERM_PANE,
  SPLIT_PANE,
  TERM_PANE,
  backend,
  emitEvent,
  makeElevation,
  makeSnapshot,
  resetBackend,
  withSplitTerminal,
} from './test/backend';

function resetStore() {
  useStore.setState({
    snapshot: null,
    ready: false,
    profiles: [],
    elevation: null,
    elevateOnce: {},
    reopenSeq: {},
    terminalMenu: null,
    ctx: null,
    palette: false,
    paletteQuery: '',
    paletteSel: 0,
    newSession: false,
    settings: false,
    confirm: null,
    toast: null,
    sel: null,
    editMode: false,
  });
}

const paneEl = (id: string) => document.querySelector(`[data-pane="${id}"]`) as HTMLElement;
const waitForBoot = () => screen.findByText('Terminal++');

/** 관리자 위험 안내를 이미 확인한 스냅샷. */
function acked(snap: Snapshot = makeSnapshot()): Snapshot {
  return { ...snap, defaults: { ...snap.defaults!, elevationAck: true } };
}

/** 빈 블럭의 `⌄` 로 터미널 목록을 연다. */
async function openList(paneId = EMPTY_PANE) {
  fireEvent.click(within(paneEl(paneId)).getByLabelText('다른 터미널로 열기'));
  return screen.findByRole('menu', { name: '터미널 종류' });
}

/** 그 창을 띄우며 `pty_open` 에 실려 간 `elevate`. */
const elevateSent = (paneId: string) =>
  backend.allArgs('pty_open').filter((a) => a.paneId === paneId).map((a) => a.elevate);

beforeEach(() => {
  resetBackend();
  resetStore();
});
afterEach(cleanup);

describe('빈 블럭의 터미널 열기', () => {
  it('본 버튼은 기본 셸 이름을 달고 곧바로 연다', async () => {
    render(<App />);
    await waitForBoot();

    const main = within(paneEl(EMPTY_PANE)).getByText('▮ 터미널 열기').closest('button')!;
    expect(main).toHaveTextContent('pwsh');
    fireEvent.click(main);

    await waitFor(() => expect(backend.calls).toContain('pane_open_terminal'));
    // 고르지 않았으면 무엇을 띄울지 Rust 에 맡긴다.
    expect(backend.lastArgs('pane_open_terminal')?.launch).toBeUndefined();
  });

  it('⌄ 는 이 PC 에서 찾은 터미널을 늘어놓고, 고른 것을 그대로 보낸다', async () => {
    render(<App />);
    await waitForBoot();

    const list = await openList();
    const names = within(list)
      .getAllByRole('menuitem')
      .filter((el) => el.classList.contains('tmenu__name'))
      .map((el) => el.querySelector('.menu__label')?.textContent);
    expect(names).toEqual([
      'PowerShell 7',
      'Windows PowerShell',
      '명령 프롬프트',
      'Ubuntu · WSL',
      'Debian · WSL',
      'Git Bash',
      'SSH 원격',
    ]);
    // 지금 기본값에 표시가 붙는다.
    expect(within(list).getByText('PowerShell 7').closest('button')).toHaveTextContent('기본');
    // 호스트가 없는 SSH 는 고를 수 없다.
    expect(within(list).getByText('SSH 원격').closest('button')).toBeDisabled();

    fireEvent.click(within(list).getByText('Debian · WSL'));

    await waitFor(() =>
      expect(backend.lastArgs('pane_open_terminal')).toEqual({
        sessionId: 'ses_test',
        paneId: EMPTY_PANE,
        launch: { shell: 'wsl', distro: 'Debian', elevated: false },
      }),
    );
    await waitFor(() => expect(paneEl(EMPTY_PANE)).toHaveTextContent('Debian · 새 터미널'));
    expect(screen.queryByRole('menu', { name: '터미널 종류' })).toBeNull();
  });

  it('Esc 는 목록만 닫는다', async () => {
    render(<App />);
    await waitForBoot();
    await openList();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '터미널 종류' })).toBeNull();
    expect(backend.calls).not.toContain('pane_open_terminal');
  });

  it('우클릭 메뉴에서도 기본값을 보이고 목록을 연다', async () => {
    render(<App />);
    await waitForBoot();

    fireEvent.contextMenu(paneEl(EMPTY_PANE));
    expect(screen.getByText('터미널 열기 (기본: pwsh)')).toBeInTheDocument();
    fireEvent.click(screen.getByText('다른 터미널로 열기…'));

    expect(await screen.findByRole('menu', { name: '터미널 종류' })).toBeInTheDocument();
  });

  it('나눠 생긴 블럭은 나눠 준 터미널의 셸을 따른다 — 권한은 물려받지 않는다', async () => {
    const snap = withSplitTerminal();
    const split = snap.sessions[0].panes.find((p) => p.id === SPLIT_PANE)!;
    split.splitFrom!.launch = { shell: 'gitbash' };
    backend.snapshot = snap;
    render(<App />);
    await waitForBoot();

    const main = within(paneEl(SPLIT_PANE)).getByText('▮ 터미널 열기').closest('button')!;
    expect(main).toHaveTextContent('bash');
    expect(main).not.toHaveTextContent('🛡');
    expect(paneEl(SPLIT_PANE)).toHaveTextContent('나눠 준 터미널(bash)의 폴더에서 시작합니다');
  });

  it('명령 팔레트에 찾은 터미널마다 사용자 · 관리자 항목이 있다', async () => {
    backend.snapshot = acked();
    render(<App />);
    await waitForBoot();

    act(() => useStore.getState().openPalette());
    fireEvent.change(screen.getByPlaceholderText('명령 실행 · 세션 이동'), {
      target: { value: 'Git Bash' },
    });
    expect(screen.getByText('빈 블럭에 터미널 열기 · Git Bash')).toBeInTheDocument();
    fireEvent.click(screen.getByText('빈 블럭에 터미널 열기 · Git Bash · 관리자'));

    await waitFor(() =>
      expect(backend.lastArgs('pane_open_terminal')?.launch).toEqual({ shell: 'gitbash', elevated: true }),
    );
  });
});

describe('관리자로 열기', () => {
  it('처음에는 위험을 알리고, 확인하면 기록한 뒤 관리자로 띄운다', async () => {
    render(<App />);
    await waitForBoot();

    const list = await openList();
    fireEvent.click(within(list).getByLabelText('명령 프롬프트 관리자로 열기'));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('다른 프로그램이');
    expect(backend.calls).not.toContain('pane_open_terminal');

    fireEvent.click(within(dialog).getByText('이해했습니다 · 열기'));

    await waitFor(() =>
      expect(backend.lastArgs('pane_open_terminal')?.launch).toEqual({ shell: 'cmd', elevated: true }),
    );
    expect((backend.lastArgs('defaults_update')?.defaults as { elevationAck: boolean }).elevationAck).toBe(true);
    // 사용자가 방금 연 관리자 창 — 이것만 `elevate` 로 띄운다. 띄운 뒤에는 표시를 지운다.
    await waitFor(() => expect(elevateSent(EMPTY_PANE)).toEqual([true]));
    await waitFor(() => expect(useStore.getState().elevateOnce[EMPTY_PANE]).toBeUndefined());
    expect(within(paneEl(EMPTY_PANE)).getByText('🛡 관리자')).toBeInTheDocument();
  });

  it('위험 안내를 취소하면 아무것도 열지 않는다', async () => {
    render(<App />);
    await waitForBoot();

    const list = await openList();
    fireEvent.click(within(list).getByLabelText('PowerShell 7 관리자로 열기'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByText('취소'));

    expect(backend.calls).not.toContain('pane_open_terminal');
    expect(backend.calls).not.toContain('defaults_update');
  });

  it('한 번 확인했으면 다시 묻지 않는다 — Ctrl+클릭도 관리자다', async () => {
    backend.snapshot = acked();
    render(<App />);
    await waitForBoot();

    const main = within(paneEl(EMPTY_PANE)).getByText('▮ 터미널 열기').closest('button')!;
    fireEvent.click(main, { ctrlKey: true });

    await waitFor(() =>
      expect(backend.lastArgs('pane_open_terminal')?.launch).toEqual({
        shell: 'pwsh',
        distro: null,
        elevated: true,
      }),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('한 세션 안에 관리자 창과 사용자 창이 나란히 선다', async () => {
    const snap = acked();
    snap.sessions[0].panes[0].launch = { shell: 'pwsh' };
    backend.snapshot = snap;
    render(<App />);
    await waitForBoot();

    const list = await openList();
    fireEvent.click(within(list).getByLabelText('PowerShell 7 관리자로 열기'));
    await waitFor(() => expect(within(paneEl(EMPTY_PANE)).queryByText('🛡 관리자')).toBeInTheDocument());

    expect(within(paneEl(TERM_PANE)).queryByText('🛡 관리자')).toBeNull();
    expect(paneEl(EMPTY_PANE)).toHaveClass('pane--admin');
    expect(paneEl(TERM_PANE)).not.toHaveClass('pane--admin');
  });

  it('띄울 도구가 없으면 🛡 를 끄고 까닭과 고치는 법을 보여 준다', async () => {
    backend.elevation = makeElevation(false);
    render(<App />);
    await waitForBoot();

    const list = await openList();
    expect(within(list).getByLabelText('명령 프롬프트 관리자로 열기')).toBeDisabled();
    expect(list).toHaveTextContent('관리자 창을 띄울 도구가 없습니다');

    // Ctrl+클릭으로 몰래 관리자를 고르지도 못한다.
    fireEvent.click(within(list).getByText('명령 프롬프트'), { ctrlKey: true });
    await waitFor(() =>
      expect(backend.lastArgs('pane_open_terminal')?.launch).toEqual({ shell: 'cmd', elevated: false }),
    );
  });

  it('앱이 이미 관리자면 모든 창이 관리자라고 알리고 🛡 를 따로 두지 않는다', async () => {
    backend.elevation = { ...makeElevation(false), appElevated: true };
    render(<App />);
    await waitForBoot();

    const list = await openList();
    expect(within(list).queryByLabelText('명령 프롬프트 관리자로 열기')).toBeNull();
    expect(list).toHaveTextContent('앱이 관리자로 실행 중 · 모든 터미널이 관리자입니다');
    // 이미 돌고 있는 터미널에도 배지가 붙는다.
    expect(within(paneEl(TERM_PANE)).getByText('🛡 관리자')).toBeInTheDocument();
  });
});

describe('다시 켰을 때의 관리자 창', () => {
  /** 지난번에 관리자로 연 터미널이 있는 스냅샷 — 앱을 다시 켠 상황. */
  function restartedWithAdminPane() {
    const snap = acked();
    snap.sessions[0].panes[0] = {
      ...snap.sessions[0].panes[0],
      alive: false,
      launch: { shell: 'pwsh', elevated: true },
      title: 'pwsh · 관리자 터미널',
    };
    backend.snapshot = snap;
  }

  it('UAC 를 저절로 띄우지 않고 버튼으로 묻는다', async () => {
    restartedWithAdminPane();
    render(<App />);
    await waitForBoot();

    expect(await within(paneEl(TERM_PANE)).findByText(/아직 열지 않았습니다/)).toBeInTheDocument();
    expect(elevateSent(TERM_PANE)).toEqual([false]);
  });

  it('관리자로 다시 열기 — 그때는 `elevate` 로 띄운다', async () => {
    restartedWithAdminPane();
    render(<App />);
    await waitForBoot();

    fireEvent.click(await within(paneEl(TERM_PANE)).findByText('🛡 관리자로 다시 열기'));

    await waitFor(() => expect(elevateSent(TERM_PANE)).toEqual([false, true]));
    await waitFor(() => expect(within(paneEl(TERM_PANE)).queryByText(/아직 열지 않았습니다/)).toBeNull());
  });

  it('사용자 모드로 열기 — 그 창의 권한을 내리고 띄운다', async () => {
    restartedWithAdminPane();
    render(<App />);
    await waitForBoot();

    fireEvent.click(await within(paneEl(TERM_PANE)).findByText('사용자 모드로 열기'));

    await waitFor(() =>
      expect(backend.lastArgs('pane_set_launch')).toEqual({
        sessionId: 'ses_test',
        paneId: TERM_PANE,
        launch: { shell: 'pwsh', elevated: false },
      }),
    );
    await waitFor(() => expect(elevateSent(TERM_PANE)).toEqual([false, false]));
    await waitFor(() => expect(within(paneEl(TERM_PANE)).queryByText('🛡 관리자')).toBeNull());
    expect(within(paneEl(TERM_PANE)).queryByText(/아직 열지 않았습니다/)).toBeNull();
  });

  it('UAC 를 취소하면 그렇게 알리고 다시 열 버튼을 둔다', async () => {
    backend.snapshot = acked();
    render(<App />);
    await waitForBoot();

    const list = await openList();
    fireEvent.click(within(list).getByLabelText('PowerShell 7 관리자로 열기'));
    await waitFor(() => expect(elevateSent(EMPTY_PANE)).toEqual([true]));

    act(() => emitEvent('pty://exit', { paneId: EMPTY_PANE, code: 1223, reason: 'elevationCancelled' }));

    expect(await within(paneEl(EMPTY_PANE)).findByText(/관리자 권한 확인이 취소되었습니다/)).toBeInTheDocument();
    expect(within(paneEl(EMPTY_PANE)).getByText('사용자 모드로 열기')).toBeInTheDocument();
  });
});

describe('새 세션', () => {
  it('앱 기본값이 채워진 채로 뜨고, 고른 터미널 · 권한으로 만든다', async () => {
    backend.snapshot = acked();
    render(<App />);
    await waitForBoot();

    act(() => useStore.getState().openNewSession());
    const select = (await screen.findByText('터미널')).closest('.field')!.querySelector('select')!;
    expect(select.value).toBe('pwsh');
    expect(within(select).queryByText('SSH 원격')).toBeNull();

    fireEvent.change(select, { target: { value: 'wsl:Debian' } });
    fireEvent.click(screen.getByLabelText('🛡 관리자 권한으로 열기'));
    fireEvent.click(screen.getByText('생성'));

    await waitFor(() =>
      expect(backend.lastArgs('session_create')).toMatchObject({
        launch: { shell: 'wsl', distro: 'Debian', elevated: true },
      }),
    );
    // 새 세션의 첫 터미널은 사용자가 방금 연 것 — 관리자로 띄운다.
    await waitFor(() => expect(elevateSent(NEW_TERM_PANE)).toEqual([true]));
  });

  it('관리자 기본값이어도 지금 도구가 없으면 사용자 모드로 채운다', async () => {
    const snap = makeSnapshot();
    snap.defaults = { launch: { shell: 'cmd', elevated: true }, elevationBackend: 'auto', elevationAck: true };
    backend.snapshot = snap;
    backend.elevation = makeElevation(false);
    render(<App />);
    await waitForBoot();

    act(() => useStore.getState().openNewSession());
    const check = (await screen.findByLabelText('🛡 관리자 권한으로 열기')) as HTMLInputElement;
    expect(check.checked).toBe(false);
    expect(check).toBeDisabled();
    expect(screen.getByText(/관리자 창을 띄울 도구가 없습니다/)).toBeInTheDocument();
  });
});

describe('설정', () => {
  it('세션의 셸 · 관리자 기본값과 앱 기본값을 따로 저장한다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => useStore.getState().openSettings());

    const sessionShell = (await screen.findByText('셸')).closest('.field')!.querySelector('select')!;
    fireEvent.change(sessionShell, { target: { value: 'cmd' } });

    const appShell = screen.getByText('새 세션의 셸').closest('.field')!.querySelector('select')!;
    fireEvent.change(appShell, { target: { value: 'wsl:Ubuntu' } });
    const backendSelect = screen.getByText('관리자 창 도구').closest('.field')!.querySelector('select')!;
    fireEvent.change(backendSelect, { target: { value: 'gsudo' } });

    fireEvent.click(screen.getByText('저장'));

    await waitFor(() =>
      expect((backend.lastArgs('session_update')?.patch as { launch: unknown }).launch).toEqual({
        shell: 'cmd',
        distro: null,
        elevated: false,
      }),
    );
    await waitFor(() =>
      expect(backend.lastArgs('defaults_update')?.defaults).toEqual({
        launch: { shell: 'wsl', distro: 'Ubuntu', elevated: false },
        elevationBackend: 'gsudo',
        elevationAck: false,
      }),
    );
  });

  it('앱 기본값을 건드리지 않으면 기록하지 않는다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => useStore.getState().openSettings());

    fireEvent.click(await screen.findByText('저장'));
    await waitFor(() => expect(backend.calls).toContain('session_update'));
    expect(backend.calls).not.toContain('defaults_update');
  });

  it('고른 도구를 쓸 수 없으면 그 까닭을 상태 줄에 적는다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => useStore.getState().openSettings());

    expect(await screen.findByText(/관리자 창: gsudo/)).toBeInTheDocument();
    const backendSelect = screen.getByText('관리자 창 도구').closest('.field')!.querySelector('select')!;
    fireEvent.change(backendSelect, { target: { value: 'sudo' } });
    expect(screen.getByText(/사용할 수 없음 — 윈도우 sudo 가 '새 창' 모드/)).toBeInTheDocument();
  });

  it('다시 찾기는 감지를 새로 돌린다', async () => {
    render(<App />);
    await waitForBoot();
    act(() => useStore.getState().openSettings());

    backend.profiles = backend.profiles.filter((p) => p.launch.shell !== 'gitbash');
    fireEvent.click(await screen.findByText('↻ 다시 찾기'));

    await waitFor(() => expect(useStore.getState().profiles).toHaveLength(6));
    expect(backend.calls).toContain('profiles_refresh');
  });
});
