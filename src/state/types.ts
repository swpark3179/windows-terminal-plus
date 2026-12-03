/**
 * Rust(`rterm-core`)가 내려주는 모양을 그대로 옮긴 타입들.
 * 레이아웃 계산은 전부 Rust 가 하므로 여기에는 규칙이 아니라 모양만 있다.
 */

export type PaneKind = 'empty' | 'term' | 'md' | 'text' | 'image';
/** 터미널 종류. `powershell` 은 Windows PowerShell 5.1, `gitbash` 는 Git for Windows 의 bash. */
export type Shell = 'pwsh' | 'powershell' | 'cmd' | 'wsl' | 'gitbash' | 'ssh';

/**
 * 터미널 하나를 **무엇으로, 어떤 권한으로** 띄울지 (Rust `Launch`).
 *
 * 새 세션 · 빈 블럭의 "터미널 열기" · 세션 설정 · 앱 기본값이 모두 이 모양을 주고받는다.
 */
export interface Launch {
  shell: Shell;
  /** WSL 배포판. 없으면 기본 배포판. WSL 이 아니면 늘 없다. */
  distro?: string | null;
  /** 관리자 권한으로 띄우는가. */
  elevated?: boolean;
}

/** 이 PC 에 깔린 터미널 하나 (Rust `profiles::ProfileInfo`). 목록 순서는 Rust 가 정한다. */
export interface ProfileInfo {
  id: string;
  /** 권한은 비어 있다 — 권한은 고를 때 붙인다. */
  launch: Launch;
  /** 목록에 보일 이름 — `PowerShell 7`, `Ubuntu-22.04 (WSL)` … */
  label: string;
  /** 띄울 실행 파일. 툴팁에 보인다. */
  program: string;
  /** WSL 의 기본 배포판인가. */
  defaultDistro?: boolean;
}

/** 관리자 창을 띄울 도구 설정. `auto` 는 윈도우 sudo(인라인) → gsudo 순. */
export type ElevationBackend = 'auto' | 'sudo' | 'gsudo';
export type ElevationTool = 'sudo' | 'gsudo';
/** 윈도우 내장 sudo 의 상태 — 이 창 안에 띄울 수 있는 것은 `inline` 뿐이다. */
export type SudoMode = 'missing' | 'disabled' | 'newWindow' | 'disableInput' | 'inline';

/** 도구 설정 하나로 관리자 창을 띄울 수 있는가. 판정은 Rust 가 하고 화면은 그린다. */
export interface ElevationAvailability {
  ok: boolean;
  /** 쓸 도구. 앱이 이미 관리자라 감쌀 필요가 없으면 없다. */
  tool?: ElevationTool | null;
  /** 쓸 수 없는 까닭과 고치는 법. */
  reason?: string | null;
}

/** 지금 PC 에서 관리자 창을 어떻게 띄울 수 있는지 (Rust `elevation::ElevationView`). */
export interface ElevationInfo {
  /** 앱 자체가 관리자로 돌고 있다 — 모든 창이 이미 관리자다. */
  appElevated: boolean;
  sudoMode: SudoMode;
  sudoPath?: string | null;
  gsudoPath?: string | null;
  backends: Record<ElevationBackend, ElevationAvailability>;
}

/** 앱 전체 기본값 (Rust `Defaults`). 새 세션이 이 값으로 시작한다. */
export interface Defaults {
  launch: Launch;
  elevationBackend: ElevationBackend;
  /** 관리자 창의 위험 안내를 읽고 확인했는가. */
  elevationAck: boolean;
}
export type MdMode = 'view' | 'edit';

/** 빈 블럭에서 새로 만들 수 있는 파일 종류. */
export type NewFileKind = 'md' | 'txt';

/** 마크다운 뷰어 표시 설정 — 창이 아니라 앱 전체에 걸린다. */
export type MdTheme = 'light' | 'dark';
export type MdFont = 'sans' | 'serif' | 'mono';

export interface MdPrefs {
  theme: MdTheme;
  font: MdFont;
  /** 목차 패널을 펼쳐 두는가. */
  toc: boolean;
  /** 본문 너비를 읽기 좋은 폭으로 좁히는가. */
  narrow: boolean;
}

/** 터미널 창에서 돌고 있는 AI CLI. */
export type AiKind = 'claude' | 'codex';

/** 디자인의 `dir: v/h` 에 대응. */
export type SplitDir = 'leftRight' | 'topBottom';
export type MergeAxis = 'row' | 'col';
export type MergeRejectReason = 'tooFew' | 'missing' | 'notAligned' | 'tooManyPrograms';

export interface EnvVar {
  k: string;
  v: string;
}

export interface Grid {
  cols: number;
  rows: number;
  /** 트랙별 몫. 길이는 cols/rows 와 같다. `grid-template-*` 의 fr 값이 된다. */
  colWeights: number[];
  rowWeights: number[];
}

/** 크기를 조절할 트랙 방향. */
export type TrackAxis = 'col' | 'row';

export interface Pane {
  id: string;
  kind: PaneKind;
  title: string;
  /** CSS grid 좌표 — `grid-area: r / c / span rs / span cs`. */
  r: number;
  c: number;
  rs: number;
  cs: number;
  /** 폰트 px. 14 = 100%. */
  zoom: number;
  alive: boolean;
  /** 셸이 알려 준 마지막 작업 폴더. 다음에 이 창을 열 때의 시작 위치. */
  cwd?: string | null;
  /** 스냅샷을 찍을 때 이 창에서 돌고 있던 AI CLI. */
  ai?: AiKind | null;
  /** 터미널: 이 창을 어떤 셸 · 권한으로 열었는가. 옛 스냅샷에는 없다 — 세션 셸을 사용자 권한으로. */
  launch?: Launch | null;
  /** 빈 블럭: 터미널을 나눠 생겼다면 나눠 준 창. 무엇인가 열리면 지워진다. */
  splitFrom?: SplitOrigin | null;
  path?: string | null;
  content?: string | null;
  mode?: MdMode | null;
  /** 이미지 패널의 확대 배율(%). 없으면 창에 맞춤. */
  imageZoom?: number | null;
  dirty: boolean;
  /** 사용자가 붙인 창 제목. 없으면 터미널은 지금 폴더(pwd), 파일은 파일 이름. */
  customTitle?: string | null;
  /** 이 창의 제목줄을 숨겼는가. 기본은 보인다. */
  headerHidden?: boolean;
}

export interface Session {
  id: string;
  name: string;
  cwd: string;
  /** 이 세션에서 "터미널 열기" 를 누르면 뜨는 셸 (세션 기본값). */
  shell: Shell;
  /** `wsl` 셸일 때의 배포판. */
  distro?: string | null;
  /** 이 세션의 "터미널 열기" 를 관리자 권한으로 띄우는가. */
  elevated?: boolean;
  start: string;
  sshHost: string;
  color: number;
  env: EnvVar[];
  grid: Grid;
  panes: Pane[];
  /** 혼자 세션 영역을 가득 채우고 있는 창. 없으면 평소의 격자 배치. */
  fullPaneId?: string | null;
}

export interface Snapshot {
  version: number;
  sessions: Session[];
  activeId: string;
  /**
   * 세션 탭을 타이틀바 아래 따로 한 줄로 펼치는가 (Ctrl+B). `false` 면 탭이 타이틀바 안에 선다 —
   * 예전에는 탭이 통째로 숨었지만 이제는 어느 쪽이든 모든 세션 · `＋` 가 보인다.
   */
  tabsOpen: boolean;
  savedAtEpoch?: number | null;
  /** 앱 전체 기본값. Rust 는 늘 보내지만 옛 모양의 테스트 데이터에는 없을 수 있다. */
  defaults?: Defaults;
}

export interface Boot {
  snapshot: Snapshot;
  restored: boolean;
  home: string;
  snapshotPath: string;
  /** 이 PC 에 깔린 터미널. */
  profiles: ProfileInfo[];
  elevation: ElevationInfo;
}

/** 다시 훑은 결과 (`profiles_refresh`). */
export interface Probed {
  profiles: ProfileInfo[];
  elevation: ElevationInfo;
}

/** 병합 판정. 드래그 중에도 이 값으로 오버레이 색을 정한다. */
export type MergeVerdict =
  | {
      status: 'ok';
      keepId: string;
      r: number;
      c: number;
      rs: number;
      cs: number;
      axis: MergeAxis;
      count: number;
    }
  | { status: 'rejected'; reason: MergeRejectReason; message: string };

export interface SplitResult {
  snapshot: Snapshot;
  newPaneId: string;
}

export interface MergeResult {
  snapshot: Snapshot;
  keepId: string;
  message: string;
}

export interface SpawnResult {
  /** 화면에 다시 그릴 내용(ANSI). */
  restored: string;
  banner: string;
  /** 이미 돌고 있던 셸에 다시 붙었는지. */
  attached: boolean;
  /** 끄기 전에 돌던 AI 를 대신 다시 띄우는 중이면 그 종류. */
  resumed?: AiKind | null;
  /**
   * 관리자 창이라 **띄우지 않고** 기다리는 중 — 화면이 "관리자로 다시 열기" 를 보여 준다.
   * 앱을 다시 켤 때 UAC 창이 한꺼번에 뜨지 않게 한다.
   */
  held?: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  ext: string;
  size: string;
  isMarkdown: boolean;
  isImage: boolean;
}

export interface ImageDoc {
  /** `data:image/png;base64,...` */
  dataUrl: string;
  mime: string;
  bytes: number;
}

export interface FileDoc {
  name: string;
  path: string;
  isMarkdown: boolean;
  content: string;
}

export interface SaveResult {
  path: string;
  bytes: number;
  snapshot: Snapshot;
}

/**
 * 나눠 준 터미널의 폴더를 물려받겠다는 요청 (`pane_open_terminal`).
 *
 * 나눌 때 본 폴더를 함께 보내므로, 그 사이 그 터미널이 자리를 옮겼으면 Rust 가 요청을 버린다.
 */
/**
 * 분할로 갓 생긴 빈 블럭이 누구에게서 나왔는지 (Rust `SplitOrigin`).
 *
 * 여기에 터미널을 열면 나눠 준 터미널이 **그때** 서 있는 폴더에서 뜬다. 판정은 Rust 가 탐색기로
 * 열기와 같은 순서로 한다(셸이 지금 알려 주는 폴더 → 마지막으로 알던 폴더 → 나눌 때의 폴더).
 */
export interface SplitOrigin {
  /** 나눠 준 터미널의 창 id. */
  paneId: string;
  /** 나눌 때 그 터미널이 서 있던 폴더 — 그 터미널이 그새 닫혔을 때의 예비값. */
  cwd?: string | null;
  /** 나눌 때 그 터미널의 셸(권한은 뺀 것). 여기에 여는 터미널이 이 셸을 따른다. */
  launch?: Launch | null;
}

/**
 * 탐색기로 연 폴더와, 그 폴더를 어디서 알아냈는지 (`pane_reveal_cwd`).
 *
 * `live` 는 셸이 지금 알려 주고 있는 폴더 — 그 터미널의 `pwd` 다. 셸 통합이 없거나 셸이
 * 끝났으면 창에 마지막으로 적힌 폴더(`last`)로, 그것마저 없으면 세션 폴더(`session`)로 물러난다.
 */
export type CwdSource = 'live' | 'last' | 'session';

export interface Revealed {
  path: string;
  source: CwdSource;
}

export interface SessionPatch {
  name?: string;
  cwd?: string;
  shell?: Shell;
  start?: string;
  sshHost?: string;
  env?: EnvVar[];
  /** 세션 기본값 — 셸 · WSL 배포판 · 관리자. `shell` 과 함께 오면 이쪽이 이긴다. */
  launch?: Launch;
}

export interface PtyExitEvent {
  paneId: string;
  code: number;
  /** 끝난 까닭을 Rust 가 알 때 — 관리자 권한 확인(UAC)을 취소했다. */
  reason?: 'elevationCancelled';
}

/** 셸이 알려 준 작업 폴더가 바뀌었다 (`pty://cwd`). 폴더를 읽어 내는 규칙은 Rust 에만 있다. */
export interface PtyCwdEvent {
  paneId: string;
  cwd: string;
}

/** 화면이 붙어 있지 않은 터미널에서 벨·알림이 왔다 (`pty://bell`). */
export interface PtyBellEvent {
  paneId: string;
}

/** 옆 창으로 옮겨 갈 방향 (Alt+방향키). */
export type NavDir = 'left' | 'right' | 'up' | 'down';

/** 세션 탭 색상 dot — 디자인의 `DOT` 상수. */
export const DOT_COLORS = ['#c96442', '#7a5cc0', '#c9a03f', '#5a8f52', '#3f7fa8'];

/** 감지 목록에 없는 셸을 보여 줄 때의 이름. 감지된 것은 `ProfileInfo.label` 을 쓴다. */
export const SHELL_LABELS: Record<Shell, string> = {
  pwsh: 'PowerShell 7',
  powershell: 'Windows PowerShell',
  cmd: '명령 프롬프트',
  wsl: 'WSL',
  gitbash: 'Git Bash',
  ssh: 'SSH 원격',
};

/** 패널 종류 배지 색 — 디자인의 `kc`. */
export const KIND_STYLE: Record<
  Exclude<PaneKind, 'empty'>,
  { label: string; fg: string; ring: string; bg: string }
> = {
  term: { label: 'TERM', fg: '#3f7a37', ring: '#cfe0cb', bg: '#f1f6ef' },
  md: { label: 'MD', fg: '#a04f2e', ring: '#e8cfc4', bg: '#fbf1ec' },
  text: { label: 'TXT', fg: '#7a5232', ring: '#e6dcc8', bg: '#f9f5ea' },
  image: { label: 'IMG', fg: '#3f5fa8', ring: '#ccd6ea', bg: '#f0f3fa' },
};


export const ZOOM_BASE = 14;
export const ZOOM_MIN = 9;
export const ZOOM_MAX = 34;
