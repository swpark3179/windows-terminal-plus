/**
 * 테스트용 가짜 Rust 백엔드.
 *
 * 병합 규칙 자체는 `rterm-core` 의 Rust 테스트가 검증한다. 여기서 확인하려는 것은
 * **UI 배선** — 드래그가 판정을 물어보는지, 거부 사유가 토스트로 뜨는지,
 * 성공하면 레이아웃이 갈아 끼워지는지 — 이라서 판정은 시나리오별로 미리 정해 둔다.
 */

import type {
  ElevationInfo,
  Launch,
  MergeVerdict,
  Pane,
  ProfileInfo,
  Session,
  Snapshot,
} from '../state/types';

export const TERM_PANE = 'p-term';
export const EMPTY_PANE = 'p-empty';
export const TEXT_PANE = 'p-text';
export const NEW_SESSION = 'ses_new';
export const NEW_TERM_PANE = 'p-new-term';
export const NEW_FILE_PANE = 'p-new-file';
/** 터미널을 나눠 갓 생긴 빈 블럭. */
export const SPLIT_PANE = 'p-split';
/** 그 터미널이 서 있는 폴더 — 나눈 자리가 물려받을 값. */
export const TERM_CWD = 'C:/work/rterm/src';

/** 이 PC 에서 찾은 터미널 — Rust `profiles::build` 의 순서와 이름. */
export function makeProfiles(): ProfileInfo[] {
  return [
    { id: 'pwsh', launch: { shell: 'pwsh' }, label: 'PowerShell 7', program: 'C:/Program Files/PowerShell/7/pwsh.exe' },
    { id: 'powershell', launch: { shell: 'powershell' }, label: 'Windows PowerShell', program: 'powershell.exe' },
    { id: 'cmd', launch: { shell: 'cmd' }, label: '명령 프롬프트', program: 'C:/Windows/System32/cmd.exe' },
    {
      id: 'wsl:Ubuntu',
      launch: { shell: 'wsl', distro: 'Ubuntu' },
      label: 'Ubuntu · WSL',
      program: 'wsl.exe',
      defaultDistro: true,
    },
    { id: 'wsl:Debian', launch: { shell: 'wsl', distro: 'Debian' }, label: 'Debian · WSL', program: 'wsl.exe' },
    { id: 'bash', launch: { shell: 'gitbash' }, label: 'Git Bash', program: 'C:/Program Files/Git/bin/bash.exe' },
    { id: 'ssh', launch: { shell: 'ssh' }, label: 'SSH 원격', program: 'ssh' },
  ];
}

/** 관리자 창 도구 — 기본은 gsudo 만 있는 PC. `ok: false` 로 바꿔 "도구 없음" 을 흉내 낸다. */
export function makeElevation(ok = true): ElevationInfo {
  const gsudo = ok
    ? { ok: true, tool: 'gsudo' as const, reason: null }
    : { ok: false, tool: null, reason: 'gsudo 가 없습니다 — gsudo 를 설치하세요 (winget install gerardog.gsudo)' };
  return {
    appElevated: false,
    sudoMode: 'newWindow',
    sudoPath: 'C:/Windows/System32/sudo.exe',
    gsudoPath: ok ? 'C:/Program Files/gsudo/Current/gsudo.exe' : null,
    backends: {
      auto: ok ? gsudo : { ok: false, tool: null, reason: '관리자 창을 띄울 도구가 없습니다' },
      sudo: { ok: false, tool: null, reason: "윈도우 sudo 가 '새 창' 모드라 이 창 안에 띄울 수 없습니다" },
      gsudo,
    },
  };
}

const SHORT: Record<Launch['shell'], string> = {
  pwsh: 'pwsh',
  powershell: 'powershell',
  cmd: 'cmd',
  wsl: 'wsl',
  gitbash: 'bash',
  ssh: 'ssh',
};

/** Rust `layout::terminal_title` 과 같은 제목. */
export function terminalTitle(l: Launch): string {
  const label = l.shell === 'wsl' && l.distro ? l.distro : SHORT[l.shell];
  return `${label} · ${l.elevated ? '관리자 터미널' : '새 터미널'}`;
}

function pane(id: string, over: Partial<Pane>): Pane {
  return {
    id,
    kind: 'empty',
    title: '빈 블럭',
    r: 1,
    c: 1,
    rs: 1,
    cs: 1,
    zoom: 14,
    alive: false,
    dirty: false,
    ...over,
  };
}

export function makeSnapshot(): Snapshot {
  const session: Session = {
    id: 'ses_test',
    name: 'rterm · main',
    cwd: 'C:/work/rterm',
    shell: 'pwsh',
    distro: null,
    elevated: false,
    start: '',
    sshHost: '',
    color: 0,
    env: [],
    grid: { cols: 2, rows: 1, colWeights: [1, 1], rowWeights: [1] },
    panes: [
      pane(TERM_PANE, { kind: 'term', title: 'pwsh · 새 터미널', alive: true, c: 1 }),
      pane(EMPTY_PANE, { c: 2 }),
    ],
  };
  return {
    version: 1,
    sessions: [session],
    activeId: session.id,
    tabsOpen: true,
    savedAtEpoch: 1_700_000_000,
    defaults: { launch: { shell: 'pwsh' }, elevationBackend: 'auto', elevationAck: false },
  };
}

/** 병합 후 두 창이 하나로 합쳐진 스냅샷. */
export function mergedSnapshot(): Snapshot {
  const snap = makeSnapshot();
  snap.sessions[0].grid = { cols: 1, rows: 1, colWeights: [1], rowWeights: [1] };
  snap.sessions[0].panes = [
    pane(TERM_PANE, { kind: 'term', title: 'pwsh · 새 터미널', alive: true, c: 1, cs: 1 }),
  ];
  return snap;
}

/** 세션이 하나 더 생긴 스냅샷 — 새 세션은 터미널 하나가 세션을 가득 채운 채로 태어난다. */
export function withNewSession(): Snapshot {
  const snap = makeSnapshot();
  const term = pane(NEW_TERM_PANE, { kind: 'term', title: 'pwsh · 새 터미널' });
  const fresh: Session = {
    ...snap.sessions[0],
    id: NEW_SESSION,
    name: '새 세션 2',
    grid: { cols: 1, rows: 1, colWeights: [1], rowWeights: [1] },
    panes: [term],
    fullPaneId: NEW_TERM_PANE,
  };
  return { ...snap, sessions: [...snap.sessions, fresh], activeId: NEW_SESSION };
}

/**
 * 터미널 창을 위·아래로 나눈 뒤의 스냅샷.
 *
 * 나눠 준 터미널은 셸 통합으로 폴더를 알려 준 상태다 — 갓 생긴 빈 블럭이 물려받을 값.
 */
export function withSplitTerminal(): Snapshot {
  const snap = makeSnapshot();
  const session = snap.sessions[0];
  session.grid = { cols: 2, rows: 2, colWeights: [1, 1], rowWeights: [1, 1] };
  session.panes = [
    pane(TERM_PANE, {
      kind: 'term',
      title: 'pwsh · 새 터미널',
      alive: true,
      r: 1,
      c: 1,
      cwd: TERM_CWD,
    }),
    // Rust 는 터미널을 나눠 생긴 블럭에 어디서 나왔는지를 적어 둔다 (셸은 권한을 뺀 것).
    pane(SPLIT_PANE, {
      r: 2,
      c: 1,
      splitFrom: { paneId: TERM_PANE, cwd: TERM_CWD, launch: { shell: 'pwsh' } },
    }),
    pane(EMPTY_PANE, { r: 1, c: 2, rs: 2 }),
  ];
  return snap;
}

/** 두 번째 칸이 저장되지 않은 텍스트 편집기인 스냅샷. */
export function makeDirtySnapshot(): Snapshot {
  const snap = makeSnapshot();
  snap.sessions[0].panes[1] = pane(TEXT_PANE, {
    kind: 'text',
    title: 'notes.txt',
    c: 2,
    path: 'C:/work/rterm/notes.txt',
    content: '<div>메모</div>',
    dirty: true,
  });
  return snap;
}

/** 두 번째 칸이 방금 만든 마크다운 파일인 스냅샷. */
export function withCreatedFile(args?: { name?: string }): Snapshot {
  const snap = makeSnapshot();
  const name = `${(args?.name ?? '메모').trim()}.md`;
  snap.sessions[0].panes[1] = pane(NEW_FILE_PANE, {
    kind: 'md',
    title: name,
    c: 2,
    path: `C:/work/rterm/${name}`,
    content: `# ${args?.name ?? '메모'}\n\n`,
    mode: 'edit',
  });
  return snap;
}

/** 두 세션 — 두 번째 세션의 터미널이 살아 있다 (탭 전환 · 닫기 확인 · 알림 점). */
export const SECOND_SESSION = 'ses_second';
export const SECOND_TERM_PANE = 'p-second-term';

export function withTwoSessions(): Snapshot {
  const snap = makeSnapshot();
  const second: Session = {
    ...snap.sessions[0],
    id: SECOND_SESSION,
    name: 'api · 서버',
    cwd: 'C:/work/api',
    color: 1,
    grid: { cols: 1, rows: 1, colWeights: [1], rowWeights: [1] },
    panes: [pane(SECOND_TERM_PANE, { kind: 'term', title: 'pwsh · 새 터미널', alive: true })],
  };
  return { ...snap, sessions: [...snap.sessions, second] };
}

// ── 이벤트 (`@tauri-apps/api/event` 대역) ─────────────────
//
// 스토어는 부팅 때 한 번만 듣기 시작하므로(모듈 단위) 처리기는 테스트를 넘어 남는다 — 그래서
// `resetBackend` 가 지우지 않는다. 처리기는 늘 그때의 스토어를 읽으므로 그래도 된다.
type Listener = (event: { payload: unknown }) => void;
const listeners = new Map<string, Set<Listener>>();

export function fakeListen(name: string, fn: Listener): Promise<() => void> {
  const set = listeners.get(name) ?? new Set<Listener>();
  set.add(fn);
  listeners.set(name, set);
  return Promise.resolve(() => set.delete(fn));
}

/** Rust 가 `app.emit(name, payload)` 한 것처럼 처리기들을 부른다. */
export function emitEvent(name: string, payload: unknown) {
  listeners.get(name)?.forEach((fn) => fn({ payload }));
}

/** 활성 세션의 창 하나를 고친 스냅샷으로 갈아 끼운다. */
function patchPane(paneId: string | undefined, patch: Partial<Pane>): Snapshot {
  const sessions = backend.snapshot.sessions.map((s) => ({
    ...s,
    panes: s.panes.map((p) => (p.id === paneId ? { ...p, ...patch } : p)),
  }));
  backend.snapshot = { ...backend.snapshot, sessions };
  return backend.snapshot;
}

/** 창을 닫으려 할 때 프론트엔드가 등록해 둔 처리기. */
export type CloseHandler = (event: { preventDefault: () => void }) => void;

export interface Backend {
  /** 부른 명령 이름 순서. */
  calls: string[];
  /** 명령별 마지막 인자 — 무엇을 보냈는지 확인할 때. */
  lastArgs: (cmd: string) => Record<string, unknown> | undefined;
  /** 명령별 인자 전부 — 보낸 **순서**까지 봐야 할 때 (한글 조합과 줄바꿈처럼). */
  allArgs: (cmd: string) => Record<string, unknown>[];
  /** `window.destroy()` 가 불렸는지 — 실제로 종료됐다는 뜻. */
  destroyed: boolean;
  /** 닫기 확인이 취소돼 기본 동작이 막혔는지. */
  closePrevented: boolean;
  closeHandler: CloseHandler | null;
  /** `layout_merge_check` 가 돌려줄 판정. */
  verdict: MergeVerdict;
  /** `layout_merge` 가 거부할 때의 사유 문구. `null` 이면 성공. */
  mergeError: string | null;
  /** `pane_create_file` 이 거부할 때의 사유 문구. `null` 이면 성공. */
  createFileError: string | null;
  /** `pty_open` 이 돌려줄 것 — 복원·재연결을 흉내 낼 때 바꾼다. */
  spawn: { restored: string; banner: string; attached: boolean; resumed?: 'claude' | 'codex' | null };
  snapshot: Snapshot;
  profiles: ProfileInfo[];
  elevation: ElevationInfo;
}

const argLog = new Map<string, Record<string, unknown>>();
const argHistory: { cmd: string; args: Record<string, unknown> }[] = [];

export const backend: Backend = {
  calls: [],
  lastArgs: (cmd: string) => argLog.get(cmd),
  allArgs: (cmd: string) => argHistory.filter((e) => e.cmd === cmd).map((e) => e.args),
  destroyed: false,
  closePrevented: false,
  closeHandler: null,
  verdict: { status: 'rejected', reason: 'tooManyPrograms', message: '프로그램이 열린 창은 하나만 병합할 수 있습니다' },
  mergeError: '프로그램이 열린 창은 하나만 병합할 수 있습니다',
  createFileError: null,
  spawn: { restored: '', banner: '', attached: false },
  snapshot: makeSnapshot(),
  profiles: makeProfiles(),
  elevation: makeElevation(),
};

export function resetBackend() {
  backend.calls = [];
  argLog.clear();
  argHistory.length = 0;
  backend.destroyed = false;
  backend.closePrevented = false;
  backend.closeHandler = null;
  backend.snapshot = makeSnapshot();
  backend.verdict = {
    status: 'rejected',
    reason: 'tooManyPrograms',
    message: '프로그램이 열린 창은 하나만 병합할 수 있습니다',
  };
  backend.mergeError = '프로그램이 열린 창은 하나만 병합할 수 있습니다';
  backend.createFileError = null;
  backend.spawn = { restored: '', banner: '', attached: false };
  backend.profiles = makeProfiles();
  backend.elevation = makeElevation();
}

/** Rust `Launch::normalized`. */
function normalized(l: Launch): Launch {
  const out: Launch = { shell: l.shell };
  if (l.shell === 'wsl' && l.distro?.trim()) out.distro = l.distro.trim();
  if (l.shell !== 'ssh' && l.elevated) out.elevated = true;
  return out;
}

/** Rust `default_launch_for` — 나눠 준 터미널의 셸, 권한은 세션 기본값. */
function defaultLaunchOf(s: Session, paneId: string | undefined): Launch {
  const fallback = normalized({ shell: s.shell, distro: s.distro, elevated: s.elevated });
  const inherited = s.panes.find((p) => p.id === paneId)?.splitFrom?.launch;
  return inherited ? normalized({ ...inherited, elevated: fallback.elevated }) : fallback;
}

function withSessionLaunch(s: Session, launch: Launch): Session {
  const l = normalized(launch);
  return { ...s, shell: l.shell, distro: l.distro ?? null, elevated: !!l.elevated };
}

export async function fakeInvoke(cmd: string, args?: unknown): Promise<unknown> {
  backend.calls.push(cmd);
  if (args && typeof args === 'object') {
    argLog.set(cmd, args as Record<string, unknown>);
    argHistory.push({ cmd, args: args as Record<string, unknown> });
  }
  switch (cmd) {
    case 'app_boot':
      return {
        snapshot: backend.snapshot,
        restored: false,
        home: 'C:/Users/tester',
        snapshotPath: 'C:/Users/tester/AppData/Roaming/rterm/sessions/snapshot.json',
        profiles: backend.profiles,
        elevation: backend.elevation,
      };
    case 'profiles_refresh':
      return { profiles: backend.profiles, elevation: backend.elevation };
    case 'defaults_update': {
      const d = (args as { defaults: NonNullable<Snapshot['defaults']> }).defaults;
      backend.snapshot = { ...backend.snapshot, defaults: { ...d, launch: normalized(d.launch) } };
      return backend.snapshot;
    }
    case 'pane_set_launch': {
      const a = args as { paneId: string; launch: Launch };
      const launch = normalized(a.launch);
      return patchPane(a.paneId, { launch, title: terminalTitle(launch) });
    }
    case 'layout_merge_check':
      return backend.verdict;
    case 'layout_merge':
      if (backend.mergeError) throw backend.mergeError;
      backend.snapshot = mergedSnapshot();
      return { snapshot: backend.snapshot, keepId: TERM_PANE, message: '가로줄 2개 창 병합' };
    case 'pane_close':
      // 닫으면 그 칸은 빈 블럭으로 돌아간다.
      backend.snapshot = makeSnapshot();
      return backend.snapshot;
    case 'pane_save': {
      // 저장하면 dirty 표시가 내려간다.
      const saved = makeDirtySnapshot();
      saved.sessions[0].panes[1].dirty = false;
      backend.snapshot = saved;
      return { path: 'C:/work/rterm/notes.txt', bytes: 6, snapshot: saved };
    }
    case 'pane_set_full': {
      // Rust 는 세션에 전체화면 대상만 적어 두고 스냅샷을 통째로 돌려준다.
      const paneId = (args as { paneId?: string | null } | undefined)?.paneId ?? null;
      const session = { ...backend.snapshot.sessions[0], fullPaneId: paneId };
      backend.snapshot = { ...backend.snapshot, sessions: [session] };
      return backend.snapshot;
    }
    case 'layout_split':
      // Rust 는 나눈 결과와 갓 생긴 빈 블럭의 id 를 함께 돌려준다.
      backend.snapshot = withSplitTerminal();
      return { snapshot: backend.snapshot, newPaneId: SPLIT_PANE };
    case 'pane_open_terminal': {
      // 물려받기는 Rust 가 나눠 준 터미널의 지금 폴더로 정한다. 여기서는 스냅샷에 적힌 그 터미널의
      // 폴더를 그대로 쓴다 (셸의 실시간 값은 Rust 테스트가 지킨다).
      const a = args as { paneId?: string; launch?: Launch | null } | undefined;
      const sessions = backend.snapshot.sessions.map((s) => {
        const launch = normalized(a?.launch ?? defaultLaunchOf(s, a?.paneId));
        const inherited = (id: string | undefined) => {
          const origin = s.panes.find((p) => p.id === id)?.splitFrom;
          if (!origin) return null;
          const source = s.panes.find((p) => p.id === origin.paneId && p.kind === 'term');
          return source?.cwd ?? origin.cwd ?? null;
        };
        const cwd = inherited(a?.paneId);
        return {
          ...s,
          panes: s.panes.map((p) =>
            p.id === a?.paneId
              ? {
                  ...p,
                  kind: 'term' as const,
                  title: terminalTitle(launch),
                  alive: true,
                  cwd,
                  launch,
                  splitFrom: null,
                }
              : p,
          ),
        };
      });
      backend.snapshot = { ...backend.snapshot, sessions };
      return backend.snapshot;
    }
    case 'session_create': {
      // Rust 가 새 세션을 "터미널 하나 · 세션 전체화면" 으로 세워 돌려준다. 탭 자리(따로 한 줄 · 타이틀바)는 그대로다.
      // 고른 터미널(없으면 앱 기본값)이 그 세션의 기본값이고 첫 터미널이다.
      const given = (args as { launch?: Launch | null } | undefined)?.launch;
      const launch = normalized(given ?? backend.snapshot.defaults?.launch ?? { shell: 'pwsh' });
      const next = { ...withNewSession(), tabsOpen: backend.snapshot.tabsOpen, defaults: backend.snapshot.defaults };
      next.sessions = next.sessions.map((s) =>
        s.id === NEW_SESSION
          ? {
              ...withSessionLaunch(s, launch),
              panes: s.panes.map((p) => ({ ...p, launch, title: terminalTitle(launch) })),
            }
          : s,
      );
      backend.snapshot = next;
      return backend.snapshot;
    }
    case 'set_tabs_open':
      backend.snapshot = { ...backend.snapshot, tabsOpen: (args as { open: boolean }).open };
      return 0;
    case 'pane_create_file': {
      // Rust 는 만들기와 열기를 한 번에 한다 — 빈 블럭이 그 파일 창으로 바뀐 스냅샷이 돌아온다.
      if (backend.createFileError) throw backend.createFileError;
      backend.snapshot = withCreatedFile(args as { name?: string } | undefined);
      return backend.snapshot;
    }
    case 'pty_open': {
      // 관리자 창은 사용자가 방금 연 것(`elevate`)이 아니면 띄우지 않는다 — Rust `should_hold`.
      const a = args as { paneId: string; elevate?: boolean };
      const pane = backend.snapshot.sessions.flatMap((s) => s.panes).find((p) => p.id === a.paneId);
      if (pane?.launch?.elevated && !a.elevate && !backend.elevation.appElevated) {
        return { restored: '', banner: '\r\n[관리자 터미널 · 버튼을 눌러 다시 여세요]\r\n', attached: false, held: true };
      }
      return { ...backend.spawn };
    }
    case 'pane_reveal_cwd':
      // 어느 폴더를 여는지는 Rust 가 정한다 — 여기서는 셸이 알려 준 폴더를 열었다고 답한다.
      return { path: TERM_CWD, source: 'live' };
    case 'session_activate': {
      const id = (args as { sessionId: string }).sessionId;
      backend.snapshot = { ...backend.snapshot, activeId: id };
      return backend.snapshot;
    }
    case 'session_delete': {
      const id = (args as { sessionId: string }).sessionId;
      const sessions = backend.snapshot.sessions.filter((s) => s.id !== id);
      const activeId = sessions.some((s) => s.id === backend.snapshot.activeId)
        ? backend.snapshot.activeId
        : sessions[0].id;
      backend.snapshot = { ...backend.snapshot, sessions, activeId };
      return backend.snapshot;
    }
    case 'session_move': {
      const a = args as { sessionId: string; toIndex: number };
      const sessions = [...backend.snapshot.sessions];
      const from = sessions.findIndex((s) => s.id === a.sessionId);
      const [moving] = sessions.splice(from, 1);
      sessions.splice(Math.min(a.toIndex, sessions.length), 0, moving);
      backend.snapshot = { ...backend.snapshot, sessions };
      return backend.snapshot;
    }
    case 'session_update': {
      const a = args as { sessionId: string; patch: Partial<Session> & { launch?: Launch } };
      const { launch, ...rest } = a.patch;
      const sessions = backend.snapshot.sessions.map((s) => {
        if (s.id !== a.sessionId) return s;
        const next = { ...s, ...rest };
        return launch ? withSessionLaunch(next, launch) : next;
      });
      backend.snapshot = { ...backend.snapshot, sessions };
      return backend.snapshot;
    }
    case 'pane_set_custom_title': {
      const a = args as { paneId: string; title: string | null };
      return patchPane(a.paneId, { customTitle: a.title?.trim() || null });
    }
    case 'pane_set_header_hidden': {
      const a = args as { paneId: string; hidden: boolean };
      return patchPane(a.paneId, { headerHidden: a.hidden });
    }
    case 'session_set_headers_hidden': {
      const hidden = (args as { hidden: boolean }).hidden;
      const sessions = backend.snapshot.sessions.map((s) =>
        s.id === backend.snapshot.activeId
          ? { ...s, panes: s.panes.map((p) => ({ ...p, headerHidden: hidden })) }
          : s,
      );
      backend.snapshot = { ...backend.snapshot, sessions };
      return backend.snapshot;
    }
    case 'pty_write':
    case 'pty_resize':
    case 'pty_clear':
    case 'pty_detach':
    case 'snapshot_flush':
      return null;
    default:
      return backend.snapshot;
  }
}

/** `getCurrentWindow()` 대역. 닫기 처리기를 붙잡아 뒀다가 테스트에서 직접 부른다. */
export const windowStub = {
  minimize: () => Promise.resolve(),
  toggleMaximize: () => Promise.resolve(),
  close: () => Promise.resolve(),
  destroy: () => {
    backend.destroyed = true;
    return Promise.resolve();
  },
  onCloseRequested: (handler: CloseHandler) => {
    backend.closeHandler = handler;
    return Promise.resolve(() => {
      backend.closeHandler = null;
    });
  },
};

/** 사용자가 창 닫기를 시도한 것처럼 만든다. */
export function requestWindowClose() {
  backend.closeHandler?.({
    preventDefault: () => {
      backend.closePrevented = true;
    },
  });
}
