/**
 * Rust(`rterm-core`)가 내려주는 모양을 그대로 옮긴 타입들.
 * 레이아웃 계산은 전부 Rust 가 하므로 여기에는 규칙이 아니라 모양만 있다.
 */

export type PaneKind = 'empty' | 'term' | 'md' | 'text' | 'image';
export type Shell = 'pwsh' | 'cmd' | 'wsl' | 'ssh';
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
  shell: Shell;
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
}

export interface Boot {
  snapshot: Snapshot;
  restored: boolean;
  home: string;
  snapshotPath: string;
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
}

export interface PtyExitEvent {
  paneId: string;
  code: number;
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

export const SHELL_LABELS: Record<Shell, string> = {
  pwsh: 'PowerShell 7 · pwsh',
  cmd: '명령 프롬프트 · cmd',
  wsl: 'WSL · Ubuntu',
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
