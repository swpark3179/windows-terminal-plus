/**
 * 앱 상태. 두 부분으로 나뉜다.
 *
 * 1. `snapshot` — Rust 가 소유한 진짜 상태의 사본. 명령을 부르고 받은 값으로 통째로 갈아 끼운다.
 * 2. 나머지 — 선택·드래그·모달처럼 화면에만 사는 값.
 */

import { listen } from '@tauri-apps/api/event';
import { create } from 'zustand';
import * as api from '../ipc/bridge';
import { captureLayout, shakePanes } from '../lib/layoutMotion';
import { loadPrefs, savePrefs } from '../lib/mdView';
import { focusPaneContent, neighborPane } from '../lib/paneNav';
import type {
  AiKind,
  MdMode,
  MdPrefs,
  MergeVerdict,
  NavDir,
  NewFileKind,
  Pane,
  PtyBellEvent,
  PtyCwdEvent,
  Session,
  Snapshot,
  SplitDir,
  TrackAxis,
} from './types';
import { ZOOM_BASE, ZOOM_MAX, ZOOM_MIN } from './types';

/**
 * 진행하기 전에 묻는 창.
 *
 * 저장하지 않은 변경이 있으면 3지선다(저장 후 진행 · 버리고 진행 · 취소), `discard*` 가 없으면
 * 2지선다(진행 · 취소)다. `danger` 면 진행 버튼이 되돌릴 수 없는 일이라는 색을 띤다.
 */
export interface ConfirmRequest {
  title: string;
  message: string;
  /** 부제 — 대상 파일 이름 등. */
  detail?: string;
  saveLabel: string;
  onSave: () => Promise<void> | void;
  discardLabel?: string;
  onDiscard?: () => Promise<void> | void;
  danger?: boolean;
}

export type ContextTarget =
  | {
      kind: 'session';
      id: string;
      x: number;
      y: number;
      /**
       * 세션 목록 드롭다운의 행에서 열었다 — 메뉴가 떠 있는 동안 목록을 닫지 않는다. 메뉴에서
       * 항목을 고르거나 메뉴 밖(목록 밖)을 눌러 메뉴를 닫을 때 목록도 함께 닫힌다.
       */
      fromList?: boolean;
    }
  | { kind: 'pane'; id: string; x: number; y: number };

interface AppState {
  // ── Rust 미러 ────────────────────────────────
  snapshot: Snapshot | null;
  restored: boolean;
  home: string;
  snapshotPath: string;
  ready: boolean;

  // ── 화면 전용 ────────────────────────────────
  query: string;
  editMode: boolean;
  /** 편집 모드에서 고른 조작. */
  op: null | 'merge' | 'swap';
  sel: string | null;
  /** 드래그로 모이는 중인 창들. */
  mergeSet: string[] | null;
  mergeVerdict: MergeVerdict | null;
  dragMerge: boolean;
  /** 커서를 따라다니는 배지 위치. */
  dragPos: { x: number; y: number } | null;
  ctx: ContextTarget | null;
  palette: boolean;
  paletteQuery: string;
  paletteSel: number;
  picker: { paneId: string } | null;
  /** 새 파일을 만들 빈 블럭. */
  newFile: { paneId: string } | null;
  /** 세션 이름을 묻는 중 — 이름을 받아야 세션이 만들어진다. */
  newSession: boolean;
  settings: boolean;
  toast: string | null;
  /** 토스트가 뜰 때마다 하나씩 는다 — 같은 글이 연달아 와도 새로 떴다는 것을 보여 주려고. */
  toastSeq: number;
  /** OS 에서 파일을 끌어오는 중. */
  fileDrop: boolean;
  /** 저장 · 버리고 진행 · 취소를 묻는 중. */
  confirm: ConfirmRequest | null;
  /** 경계를 끄는 동안의 임시 트랙 몫. 손을 떼면 Rust 로 넘어간다. */
  resizeDraft: { axis: TrackAxis; weights: number[] } | null;
  /**
   * 셸이 OSC 0/2 로 알려 준 창별 제목. 창 머리글이 이것을 먼저 쓴다.
   *
   * 스냅샷에 남기지 않는다 — 다음 실행에서는 셸이 다시 알려 주고, 그때까지는 셸 이름
   * (`pwsh · 새 터미널`)이 맞는 표시다. 반대로 세션을 오가는 동안에는 **지우지 않는다**:
   * 셸은 계속 살아 있지만 다시 붙을 때 재생되는 스크롤백에는 OSC 가 들어 있지 않다.
   */
  liveTitles: Record<string, string>;
  /**
   * 셸이 방금 알려 준 창별 작업 폴더(`pty://cwd`). 창 제목줄이 이것을 먼저 쓰고, 없으면 스냅샷의
   * `pane.cwd`(명령이 오갈 때 Rust 가 맞춰 둔 값)를 쓴다. 제목처럼 세션을 오가는 동안 지우지 않는다.
   */
  liveCwds: Record<string, string>;
  /** 보지 않는 동안 벨·알림이 온 세션 — 그 탭에 점이 찍힌다. 그 세션으로 가면 지워진다. */
  attention: Record<string, true>;
  /** 제목을 고치는 중인 창. */
  renamingPane: string | null;
  /** 탭에서 이름을 고치는 중인 세션. */
  renamingSession: string | null;
  /** 세션 목록 드롭다운이 뜬 자리 (탭 옆의 `⌄` · 타이틀바 크럼). */
  sessionList: { x: number; y: number } | null;
  /** 단축키 도움말. */
  help: boolean;
  /**
   * 우클릭 메뉴·편집 막대의 분할 항목에 마우스를 올린 동안 — 그 창 위에 새로 생길 칸을 미리 보여 준다.
   */
  splitPreview: { paneId: string; dir: SplitDir } | null;
  /** 앱을 다시 켜며 AI 를 대신 다시 띄운 창. 제목줄 칩이 잠깐 알려 준다. */
  resuming: Record<string, AiKind>;
  /** 마크다운 뷰어 표시 설정 — 창이 아니라 앱 전체의 것. */
  mdPrefs: MdPrefs;
  

  // ── 액션 ────────────────────────────────────
  boot: () => Promise<void>;
  /** Rust 상태만 다시 읽어 온다 (PTY 종료 등 프론트가 모르는 변화 반영). */
  refresh: () => Promise<void>;
  apply: (snapshot: Snapshot) => void;
  flash: (message: string) => void;
  clearToast: () => void;

  setQuery: (q: string) => void;
  /** 세션 탭을 따로 한 줄 ↔ 타이틀바 안으로 (Ctrl+B). 어느 쪽이든 세션은 다 보인다. */
  toggleTabs: () => void;
  toggleEdit: () => void;
  selectPane: (id: string) => void;
  /** Alt+방향키 — 고른 창의 옆 창을 고르고 그 안에 포커스를 준다. */
  focusNeighbor: (dir: NavDir) => void;

  splitSelected: (dir: SplitDir) => Promise<void>;
  splitPane: (paneId: string, dir: SplitDir) => Promise<void>;
  startMerge: (paneId?: string) => void;
  startSwap: (paneId?: string) => void;
  paneMouseDown: (paneId: string) => void;
  paneMouseEnter: (paneId: string) => void;
  setDragPos: (x: number, y: number) => void;
  finishMerge: () => Promise<void>;

  /** 저장하지 않은 변경이 있으면 먼저 묻고, 없으면 바로 닫는다. */
  requestClosePane: (paneId: string) => void;
  closePane: (paneId: string) => Promise<void>;
  /** 모든 세션의 편집 중인 파일을 저장한다. */
  saveAllDirty: () => Promise<void>;
  openTerminal: (paneId: string) => Promise<void>;
  openFile: (paneId: string, path: string) => Promise<void>;
  /** 세션 폴더 아래에 새 파일을 만들어 그 빈 블럭에 연다. 성공하면 `true`. */
  createFile: (paneId: string, name: string, kind: NewFileKind) => Promise<boolean>;
  /** 빈 블럭이 없으면 알려 주고, 있으면 그 창에 파일을 연다 (드롭·팔레트가 함께 쓴다). */
  openFileInFreePane: (path: string) => void;
  /**
   * 창 하나만 세션 영역 가득 보이게 / 다시 격자로.
   * 창을 지정하지 않으면 지금 전체화면인 창, 없으면 고른 창(또는 유일한 창)을 대상으로 한다.
   */
  toggleFull: (paneId?: string) => Promise<void>;
  /** 전체화면이면 창 모드로 되돌린다. 아니면 아무 일도 하지 않는다. */
  leaveFull: () => void;
  zoomBy: (paneId: string, delta: number) => Promise<void>;
  zoomReset: (paneId: string) => Promise<void>;
  setMdMode: (paneId: string, mode: MdMode) => Promise<void>;
  savePane: (paneId: string) => Promise<void>;
  /** 이 터미널이 서 있는 폴더를 파일 탐색기로 연다. */
  revealCwd: (paneId: string) => Promise<void>;
  /** 창 제목을 제자리에서 고치기 시작한다. 제목줄을 숨겨 두었으면 다시 켠다. */
  startRenamePane: (paneId: string) => void;
  cancelRenamePane: () => void;
  /** 창 제목을 바꾼다. `null`·빈 값이면 기본 표시(pwd · 파일 이름)로. */
  renamePane: (paneId: string, title: string | null) => Promise<void>;
  setPaneHeader: (paneId: string, hidden: boolean) => Promise<void>;
  /** 이 세션의 모든 창 제목줄을 한꺼번에. */
  setSessionHeaders: (hidden: boolean) => Promise<void>;

  /** 세션 이름을 묻는 창을 연다. 세션은 이름을 받은 뒤에 만들어진다. */
  openNewSession: () => void;
  closeNewSession: () => void;
  /** 이름을 받아 세션을 만든다. 성공하면 `true`. */
  createSession: (name: string) => Promise<boolean>;
  /**
   * 그 세션으로 간다. 떠 있던 세션 목록은 닫는다 — 다만 `keepList` 면 그대로 둔다(목록의 행을
   * 우클릭해 그 세션의 메뉴를 여는 중).
   */
  activateSession: (id: string, opts?: { keepList?: boolean }) => Promise<void>;
  /** 탭 순서대로 다음(+1)·이전(-1) 세션으로 (Ctrl+Tab · Ctrl+Shift+Tab). 끝에서는 돌아 나온다. */
  cycleSession: (delta: number) => void;
  duplicateSession: (id: string) => Promise<void>;
  /**
   * 세션을 닫겠다는 요청 — 저장하지 않은 파일이 있거나 터미널이 돌고 있으면 먼저 묻는다.
   * 탭 · 타이틀바 · 세션 목록의 우클릭 메뉴(`세션 삭제`)와 명령 팔레트가 이 길로 온다.
   */
  requestDeleteSession: (id: string) => void;
  deleteSession: (id: string) => Promise<void>;
  /** 그 세션의 편집 중인 파일을 저장한다. 하나라도 실패하면 `false`. */
  saveSessionDirty: (sessionId: string) => Promise<boolean>;
  startRenameSession: (id: string) => void;
  cancelRenameSession: () => void;
  renameSession: (id: string, name: string) => Promise<void>;
  /** 탭을 끌어 놓은 자리로 옮긴다. */
  moveSession: (id: string, toIndex: number) => Promise<void>;
  patchSession: (patch: Parameters<typeof api.updateSession>[1]) => Promise<void>;
  resetSnapshot: () => Promise<void>;

  openContext: (target: ContextTarget) => void;
  closeContext: () => void;
  openPalette: () => void;
  closePalette: () => void;
  setPaletteQuery: (q: string) => void;
  setPaletteSel: (i: number) => void;
  openPicker: (paneId: string) => void;
  closePicker: () => void;
  openNewFile: (paneId: string) => void;
  closeNewFile: () => void;
  setMdPrefs: (patch: Partial<MdPrefs>) => void;
  openSettings: () => void;
  closeSettings: () => void;
  setFileDrop: (on: boolean) => void;
  setConfirm: (request: ConfirmRequest | null) => void;
  setResizeDraft: (draft: { axis: TrackAxis; weights: number[] } | null) => void;
  setLiveTitle: (paneId: string, title: string) => void;
  clearLiveTitle: (paneId: string) => void;
  setSplitPreview: (preview: { paneId: string; dir: SplitDir } | null) => void;
  setResuming: (paneId: string, kind: AiKind | null) => void;
  setLiveCwd: (paneId: string, cwd: string) => void;
  /** 이 창이 속한 세션이 지금 보이지 않으면 그 탭에 점을 찍는다. */
  markAttention: (paneId: string) => void;
  openSessionList: (at: { x: number; y: number }) => void;
  closeSessionList: () => void;
  openHelp: () => void;
  closeHelp: () => void;
  resetTrackWeights: () => Promise<void>;
  closeOverlays: () => void;
}

/** 실패한 명령을 토스트로 알리고 조용히 넘어간다. */
async function guard(run: () => Promise<void>, flash: (m: string) => void) {
  try {
    await run();
  } catch (e) {
    flash(typeof e === 'string' ? e : e instanceof Error ? e.message : '작업에 실패했습니다');
  }
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** `pty://cwd` · `pty://bell` 을 한 번만 듣는다 (부팅이 다시 불려도 겹쳐 붙지 않게). */
let listening: Promise<void> | null = null;

/** 스냅샷에서 사라진 창·세션 몫을 걷어낸다. 바뀐 것이 없으면 같은 객체를 돌려준다. */
function prune<T>(map: Record<string, T>, keep: Set<string>): Record<string, T> {
  const stale = Object.keys(map).filter((id) => !keep.has(id));
  if (stale.length === 0) return map;
  const next = { ...map };
  for (const id of stale) delete next[id];
  return next;
}

export const useStore = create<AppState>((set, get) => ({
  snapshot: null,
  restored: false,
  home: '',
  snapshotPath: '',
  ready: false,

  query: '',
  editMode: false,
  op: null,
  sel: null,
  mergeSet: null,
  mergeVerdict: null,
  dragMerge: false,
  dragPos: null,
  ctx: null,
  palette: false,
  paletteQuery: '',
  paletteSel: 0,
  picker: null,
  newFile: null,
  newSession: false,
  settings: false,
  toast: null,
  toastSeq: 0,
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
  splitPreview: null,
  resuming: {},
  mdPrefs: loadPrefs(),

  boot: async () => {
    // 터미널이 그려지기(= 셸이 뜨기) **전에** 듣기 시작해야 첫 프롬프트의 폴더를 놓치지 않는다.
    // 놓쳐도 다음 명령이 돌려주는 스냅샷의 `pane.cwd` 가 메우지만, 그때까지 제목줄이 낡는다.
    listening ??= Promise.all([
      listen<PtyCwdEvent>('pty://cwd', (e) => get().setLiveCwd(e.payload.paneId, e.payload.cwd)),
      listen<PtyBellEvent>('pty://bell', (e) => get().markAttention(e.payload.paneId)),
    ])
      .then(() => undefined)
      .catch(() => undefined);
    await listening;

    const boot = await api.bootApp();
    set({
      snapshot: boot.snapshot,
      restored: boot.restored,
      home: boot.home,
      snapshotPath: boot.snapshotPath,
      ready: true,
    });
    if (boot.restored) {
      const count = boot.snapshot.sessions.length;
      get().flash(`이전 스냅샷에서 세션 ${count}개 복원 · 레이아웃/스크롤백 유지`);
    }
  },

  refresh: async () => {
    try {
      const boot = await api.bootApp();
      set({ snapshot: boot.snapshot });
    } catch {
      // 갱신 실패는 조용히 넘어간다 — 다음 명령이 어차피 새 스냅샷을 가져온다.
    }
  },

  apply: (snapshot) => {
    // 갈아 끼우기 직전의 창 자리 — 그려진 뒤 `PaneGrid` 가 무엇이 어디로 갔는지 이어 보여 준다.
    captureLayout(get().snapshot?.activeId);
    set((s) => {
      // 스냅샷에서 사라진 창의 제목·폴더는 함께 잊는다 — 세션 삭제·병합·스냅샷 초기화가 모두
      // 여기를 지나므로, 각자 지우게 하는 것보다 한 곳에서 훑는 것이 새지 않는다.
      const ids = new Set(snapshot.sessions.flatMap((x) => x.panes.map((p) => p.id)));
      const sessions = new Set(snapshot.sessions.map((x) => x.id));
      return {
        snapshot,
        liveTitles: prune(s.liveTitles, ids),
        liveCwds: prune(s.liveCwds, ids),
        attention: prune(s.attention, sessions),
        renamingPane: s.renamingPane && ids.has(s.renamingPane) ? s.renamingPane : null,
        renamingSession:
          s.renamingSession && sessions.has(s.renamingSession) ? s.renamingSession : null,
      };
    });
  },

  flash: (message) => {
    clearTimeout(toastTimer);
    set((s) => ({ toast: message, toastSeq: s.toastSeq + 1 }));
    toastTimer = setTimeout(() => set({ toast: null }), 2600);
  },

  clearToast: () => set({ toast: null }),

  setQuery: (query) => set({ query }),

  toggleTabs: () => {
    const snapshot = get().snapshot;
    if (!snapshot) return;
    const tabsOpen = !snapshot.tabsOpen;
    set({ snapshot: { ...snapshot, tabsOpen }, sessionList: null });
    void api.setTabsOpen(tabsOpen);
  },

  toggleEdit: () => {
    const editMode = get().editMode;
    // 격자를 손보려면 격자가 보여야 한다 — 편집을 켜면 전체화면은 풀린다.
    if (!editMode) get().leaveFull();
    set({
      editMode: !editMode,
      op: null,
      mergeSet: null,
      mergeVerdict: null,
      dragMerge: false,
      resizeDraft: null,
      ctx: null,
    });
  },

  selectPane: (sel) => set({ sel }),

  focusNeighbor: (dir) => {
    const { snapshot, sel } = get();
    const session = activeSession(snapshot);
    // 전체화면이면 옆 창이 보이지 않는다 — 고른 창만 바뀌면 무엇이 일어났는지 알 수 없다.
    if (!session || fullPane(session)) return;
    const from = session.panes.find((p) => p.id === sel);
    // 아직 아무것도 고르지 않았으면 왼쪽 위 창에서 시작한다.
    const next = from
      ? neighborPane(session.panes, from.id, dir)
      : [...session.panes].sort((a, b) => a.r - b.r || a.c - b.c)[0];
    if (!next) return;
    set({ sel: next.id });
    focusPaneContent(next.id);
  },

  splitSelected: async (dir) => {
    const { sel, flash } = get();
    if (!sel) {
      flash('먼저 분할할 창을 클릭해 선택하세요');
      return;
    }
    await get().splitPane(sel, dir);
  },

  splitPane: async (paneId, dir) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      const res = await api.splitPane(snapshot.activeId, paneId, dir);
      apply(res.snapshot);
      // 터미널을 나눴다면 새 블럭이 어디서 나왔는지는 Rust 가 스냅샷에 적어 둔다(`splitFrom`).
      set({ sel: res.newPaneId });
      flash(dir === 'leftRight' ? '좌·우로 분할' : '위·아래로 분할');
    }, flash);
  },

  startMerge: (paneId) => {
    get().leaveFull();
    set((s) => ({
      editMode: true,
      op: s.op === 'merge' && !paneId ? null : 'merge',
      sel: paneId ?? s.sel,
      mergeSet: null,
      mergeVerdict: null,
      dragMerge: false,
      ctx: null,
    }));
  },

  startSwap: (paneId) => {
    get().leaveFull();
    set((s) => ({
      editMode: true,
      op: s.op === 'swap' && !paneId ? null : 'swap',
      sel: paneId ?? s.sel,
      ctx: null,
    }));
  },

  paneMouseDown: (paneId) => {
    const { editMode, op, sel, snapshot, flash, apply } = get();
    if (!editMode) {
      set({ sel: paneId });
      return;
    }

    if (op === 'swap') {
      if (!sel || sel === paneId || !snapshot) {
        set({ sel: paneId });
        return;
      }
      const first = sel;
      void guard(async () => {
        const next = await api.swapPanes(snapshot.activeId, first, paneId);
        apply(next);
        set({ op: null, sel: paneId });
        flash('위치 교환 완료');
      }, flash);
      return;
    }

    if (op === 'merge') {
      set({ dragMerge: true, mergeSet: [paneId], mergeVerdict: null, sel: paneId });
      return;
    }

    set({ sel: paneId });
  },

  paneMouseEnter: (paneId) => {
    const { dragMerge, mergeSet, snapshot } = get();
    if (!dragMerge || !mergeSet || !snapshot) return;
    if (mergeSet.includes(paneId)) return;

    const next = [...mergeSet, paneId];
    set({ mergeSet: next });

    // 규칙은 Rust 한 곳에만 있다 — 미리보기도 같은 판정을 받아 쓴다.
    void api
      .checkMerge(snapshot.activeId, next)
      .then((verdict) => {
        // 판정이 돌아오는 사이 드래그가 더 진행됐으면 버린다.
        const cur = get().mergeSet;
        if (cur && cur.length === next.length && cur[cur.length - 1] === paneId) {
          set({ mergeVerdict: verdict });
        }
      })
      .catch(() => set({ mergeVerdict: null }));
  },

  setDragPos: (x, y) => set({ dragPos: { x, y } }),

  finishMerge: async () => {
    const { mergeSet, snapshot, flash, apply } = get();
    set({ dragMerge: false, dragPos: null });

    if (!mergeSet || mergeSet.length < 2 || !snapshot) {
      // 창 하나에서 끝난 드래그는 조용히 취소한다.
      set({ mergeSet: null, mergeVerdict: null });
      return;
    }

    const ids = mergeSet;
    set({ mergeSet: null, mergeVerdict: null });

    try {
      const res = await api.mergePanes(snapshot.activeId, ids);
      apply(res.snapshot);
      set({ op: null, sel: res.keepId });
      flash(res.message);
    } catch (e) {
      // 병합 불가 — 요구사항대로 사유만 알리고 레이아웃은 그대로 둔다. 어느 창들이었는지는 창이
      // 직접 짧게 흔들려 알려 준다.
      flash(typeof e === 'string' ? e : '병합할 수 없습니다');
      shakePanes(ids);
    }
  },

  requestClosePane: (paneId) => {
    const { snapshot } = get();
    const pane = activePanes(snapshot).find((p) => p.id === paneId);
    if (!pane?.dirty) {
      void get().closePane(paneId);
      return;
    }
    set({
      confirm: {
        title: '저장하지 않은 변경이 있습니다',
        message: `${pane.title} 의 변경 내용을 저장할까요?`,
        detail: pane.path ?? undefined,
        saveLabel: '저장 후 닫기',
        discardLabel: '저장하지 않고 닫기',
        onSave: async () => {
          await get().savePane(paneId);
          await get().closePane(paneId);
        },
        onDiscard: async () => {
          await get().closePane(paneId);
        },
      },
    });
  },

  closePane: async (paneId) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      // 닫힌 창은 새 id 의 빈 블럭이 되므로 `apply` 의 훑기가 옛 제목을 함께 거둔다.
      apply(await api.closePane(snapshot.activeId, paneId));
      flash('창을 닫아 빈 블럭으로');
    }, flash);
  },

  saveAllDirty: async () => {
    const { snapshot, flash } = get();
    if (!snapshot) return;
    let saved = 0;
    for (const session of snapshot.sessions) {
      for (const pane of session.panes) {
        if (!pane.dirty || !pane.path) continue;
        try {
          await api.savePane(session.id, pane.id);
          saved += 1;
        } catch (e) {
          flash(typeof e === 'string' ? e : `${pane.title} 저장에 실패했습니다`);
        }
      }
    }
    await get().refresh();
    if (saved > 0) flash(`${saved}개 파일 저장됨`);
  },

  openTerminal: async (paneId) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    const split = activePanes(snapshot).find((p) => p.id === paneId)?.splitFrom;
    await guard(async () => {
      const next = await api.openTerminalPane(snapshot.activeId, paneId);
      apply(next);
      set({ sel: paneId });
      // 어느 폴더에서 뜰지는 Rust 가 나눠 준 터미널의 **지금** 폴더로 정한다. 그래서 "물려받았다" 는
      // 말은 돌아온 스냅샷에 폴더가 적혀 있을 때만 한다 — 못 쓰는 폴더면 세션 폴더에서 뜬다.
      const opened = activePanes(next).find((p) => p.id === paneId);
      if (split && opened?.cwd) flash(`나눠 준 터미널 폴더에서 시작 · ${opened.cwd}`);
    }, flash);
  },

  openFile: async (paneId, path) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      apply(await api.openFilePane(snapshot.activeId, paneId, path));
      set({ sel: paneId });
    }, flash);
  },

  createFile: async (paneId, name, kind) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return false;
    try {
      apply(await api.createFilePane(snapshot.activeId, paneId, name, kind));
      set({ sel: paneId, newFile: null });
      flash(`새 파일 · ${name.trim()}`);
      return true;
    } catch (e) {
      // 이름이 겹치거나 쓸 수 없는 이름이면 창을 닫지 않는다 — 고쳐서 다시 누를 수 있게.
      flash(typeof e === 'string' ? e : '파일을 만들 수 없습니다');
      return false;
    }
  },

  openFileInFreePane: (path) => {
    const { snapshot, flash } = get();
    const free = activePanes(snapshot).find((p) => p.kind === 'empty');
    if (!free) {
      flash('빈 블럭이 없습니다 — Ctrl+E 로 창을 분할한 뒤 다시 열어 주세요');
      return;
    }
    void get().openFile(free.id, path);
  },

  toggleFull: async (paneId) => {
    const { snapshot, flash, apply } = get();
    const session = activeSession(snapshot);
    if (!session) return;

    const current = session.fullPaneId ?? null;
    const target = paneId ?? current ?? fullCandidate(session, get().sel);
    if (!target) {
      flash('전체화면으로 볼 창을 먼저 선택하세요');
      return;
    }
    const next = current === target ? null : target;

    await guard(async () => {
      apply(await api.setPaneFull(session.id, next));
      set({ sel: next ?? target });
      if (next) {
        // 전체화면에서는 나눌 경계가 보이지 않으므로 레이아웃 편집은 함께 끈다.
        set({
          editMode: false,
          op: null,
          mergeSet: null,
          mergeVerdict: null,
          dragMerge: false,
          resizeDraft: null,
        });
      }
      flash(next ? '전체화면 · Ctrl+Shift+F 로 창 모드' : '창 모드 · 격자로 돌아감');
    }, flash);
  },

  leaveFull: () => {
    if (activeSession(get().snapshot)?.fullPaneId) void get().toggleFull();
  },

  zoomBy: async (paneId, delta) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    const pane = activePanes(snapshot).find((p) => p.id === paneId);
    if (!pane) return;
    const zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pane.zoom + delta));
    if (zoom === pane.zoom) return;
    await guard(async () => {
      apply(await api.setPaneZoom(snapshot.activeId, paneId, zoom));
    }, flash);
  },

  zoomReset: async (paneId) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      apply(await api.setPaneZoom(snapshot.activeId, paneId, ZOOM_BASE));
    }, flash);
  },

  setMdMode: async (paneId, mode) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      apply(await api.setPaneMdMode(snapshot.activeId, paneId, mode));
      flash(mode === 'view' ? '마크다운 뷰어' : '마크다운 에디터');
    }, flash);
  },

  savePane: async (paneId) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      const res = await api.savePane(snapshot.activeId, paneId);
      apply(res.snapshot);
      flash(`저장됨 · ${res.path.split(/[\\/]/).pop()} (${res.bytes} B)`);
    }, flash);
  },

  revealCwd: async (paneId) => {
    const { flash } = get();
    await guard(async () => {
      // 어느 폴더를 여는지는 Rust 가 정한다 — 셸이 지금 알려 주고 있는 값이 먼저다
      // (`commands/reveal.rs`). 물러난 자리에서 열었으면 그렇다고 적어 준다.
      const { path, source } = await api.revealPaneCwd(paneId);
      flash(
        source === 'live'
          ? `탐색기 · ${path}`
          : source === 'last'
            ? `셸이 지금 폴더를 알려 주지 않아 마지막으로 알던 폴더를 엽니다 · ${path}`
            : `셸이 폴더를 알려 주지 않아 세션 폴더를 엽니다 · ${path}`,
      );
    }, flash);
  },

  startRenamePane: (paneId) => {
    const pane = activePanes(get().snapshot).find((p) => p.id === paneId);
    if (!pane || pane.kind === 'empty') return;
    // 제목은 제목줄에서 고친다 — 숨겨 두었으면 다시 켠다.
    if (pane.headerHidden) void get().setPaneHeader(paneId, false);
    set({ renamingPane: paneId, sel: paneId, ctx: null });
  },

  cancelRenamePane: () => set({ renamingPane: null }),

  renamePane: async (paneId, title) => {
    const { snapshot, flash, apply } = get();
    set({ renamingPane: null });
    if (!snapshot) return;
    const pane = activePanes(snapshot).find((p) => p.id === paneId);
    if (!pane) return;
    const next = title?.trim() || null;
    if (next === (pane.customTitle ?? null)) return;
    await guard(async () => {
      apply(await api.setPaneCustomTitle(snapshot.activeId, paneId, next));
      if (!next) flash(pane.kind === 'term' ? '창 제목 · 지금 폴더로 되돌림' : '창 제목 · 파일 이름으로 되돌림');
    }, flash);
  },

  setPaneHeader: async (paneId, hidden) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      apply(await api.setPaneHeaderHidden(snapshot.activeId, paneId, hidden));
      if (hidden) flash('제목줄 숨김 · 우클릭 메뉴에서 다시 켤 수 있습니다');
    }, flash);
  },

  setSessionHeaders: async (hidden) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      apply(await api.setSessionHeadersHidden(snapshot.activeId, hidden));
      flash(hidden ? '이 세션의 모든 창 제목줄을 숨김' : '이 세션의 모든 창 제목줄을 보임');
    }, flash);
  },

  openNewSession: () => set({ newSession: true, ctx: null, palette: false, sessionList: null }),
  closeNewSession: () => set({ newSession: false }),

  createSession: async (name) => {
    const { flash, apply } = get();
    try {
      const snapshot = await api.createSession(name.trim());
      apply(snapshot);
      // Rust 가 새 세션을 "터미널 하나가 세션을 가득 채운" 모습으로 세워 준다
      // (`layout::start_full_terminal`). 그 창을 고른 상태로 둬야 Ctrl+Shift+F · Ctrl+휠 처럼
      // "고른 창" 을 대상으로 하는 조작이 곧바로 듣는다.
      const session = activeSession(snapshot);
      set({
        newSession: false,
        sel: session?.fullPaneId ?? session?.panes[0]?.id ?? null,
        editMode: false,
        op: null,
        mergeSet: null,
        mergeVerdict: null,
      });
      // 설정 모달을 띄우지 않는다 — 방금 띄운 터미널을 곧바로 덮어 버리기 때문이다.
      // 대신 어디서 열 수 있는지 알려 준다 (Ctrl+, 는 터미널 안에서도 앱이 가져간다).
      flash(`새 세션 · ${session?.name ?? name.trim()} · 세부 설정은 Ctrl+,`);
      return true;
    } catch (e) {
      // 만들지 못했으면 창을 닫지 않는다 — 이름을 고쳐 다시 누를 수 있게.
      flash(typeof e === 'string' ? e : '세션을 만들 수 없습니다');
      return false;
    }
  },

  activateSession: async (id, opts) => {
    const { flash, apply } = get();
    // 그 세션을 보러 가는 것이니 알림 점은 곧바로 지운다 (왕복을 기다리지 않는다).
    set((s) => {
      if (!s.attention[id]) return s;
      const attention = { ...s.attention };
      delete attention[id];
      return { attention };
    });
    await guard(async () => {
      apply(await api.activateSession(id));
      set({
        sel: null,
        op: null,
        mergeSet: null,
        mergeVerdict: null,
        ...(opts?.keepList ? {} : { sessionList: null }),
      });
    }, flash);
  },

  cycleSession: (delta) => {
    const { snapshot } = get();
    if (!snapshot || snapshot.sessions.length < 2) return;
    const n = snapshot.sessions.length;
    const at = Math.max(0, snapshot.sessions.findIndex((s) => s.id === snapshot.activeId));
    const next = snapshot.sessions[(((at + delta) % n) + n) % n];
    void get().activateSession(next.id);
  },

  duplicateSession: async (id) => {
    const { flash, apply } = get();
    await guard(async () => {
      apply(await api.duplicateSession(id));
      set({ ctx: null, sel: null });
      flash('세션 복제');
    }, flash);
  },

  requestDeleteSession: (id) => {
    const { snapshot, flash } = get();
    if (!snapshot) return;
    const session = snapshot.sessions.find((s) => s.id === id);
    if (!session) return;
    if (snapshot.sessions.length <= 1) {
      flash('마지막 세션은 삭제할 수 없습니다');
      return;
    }
    const dirty = session.panes.filter((p) => p.dirty && p.path);
    const live = session.panes.filter((p) => p.kind === 'term' && p.alive).length;
    const ai = [...new Set(session.panes.map((p) => p.ai).filter(Boolean))].join(' · ');
    const shells = live > 0 ? `실행 중인 터미널 ${live}개가 함께 종료됩니다.` : '';

    if (dirty.length > 0) {
      set({
        ctx: null,
        confirm: {
          title: '저장하지 않은 변경이 있습니다',
          message: `${session.name} 의 파일 ${dirty.length}개를 저장하고 세션을 삭제할까요? ${shells}`.trim(),
          detail: dirty.map((p) => p.title).join(' · '),
          saveLabel: '저장 후 삭제',
          discardLabel: '저장하지 않고 삭제',
          danger: true,
          onSave: async () => {
            // 하나라도 저장하지 못했으면 지우지 않는다 — 그 변경은 이 세션에만 있다.
            if (await get().saveSessionDirty(id)) await get().deleteSession(id);
          },
          onDiscard: () => get().deleteSession(id),
        },
      });
      return;
    }
    if (live > 0) {
      set({
        ctx: null,
        confirm: {
          title: '세션을 삭제할까요?',
          message: `${session.name} — ${shells} 되돌릴 수 없습니다.`,
          detail: ai ? `실행 중인 AI · ${ai}` : undefined,
          saveLabel: '세션 삭제',
          danger: true,
          onSave: () => get().deleteSession(id),
        },
      });
      return;
    }
    void get().deleteSession(id);
  },

  deleteSession: async (id) => {
    const { flash, apply } = get();
    await guard(async () => {
      apply(await api.deleteSession(id));
      set({ ctx: null, sel: null });
      flash('세션 삭제');
    }, flash);
  },

  saveSessionDirty: async (sessionId) => {
    const { snapshot, flash } = get();
    const session = snapshot?.sessions.find((s) => s.id === sessionId);
    if (!session) return false;
    let ok = true;
    for (const pane of session.panes) {
      if (!pane.dirty || !pane.path) continue;
      try {
        await api.savePane(session.id, pane.id);
      } catch (e) {
        ok = false;
        flash(typeof e === 'string' ? e : `${pane.title} 저장에 실패했습니다`);
      }
    }
    await get().refresh();
    return ok;
  },

  startRenameSession: (id) => set({ renamingSession: id, ctx: null }),
  cancelRenameSession: () => set({ renamingSession: null }),

  renameSession: async (id, name) => {
    const { snapshot, flash, apply } = get();
    set({ renamingSession: null });
    const session = snapshot?.sessions.find((s) => s.id === id);
    const next = name.trim();
    // 이름을 지운 채 확정해도 이름 없는 세션이 되지는 않는다 (설정 화면과 같은 규칙).
    if (!session || !next || next === session.name) return;
    await guard(async () => {
      apply(await api.updateSession(id, { name: next }));
    }, flash);
  },

  moveSession: async (id, toIndex) => {
    const { snapshot, flash, apply } = get();
    const from = snapshot?.sessions.findIndex((s) => s.id === id) ?? -1;
    if (from < 0 || from === toIndex) return;
    await guard(async () => {
      apply(await api.moveSession(id, toIndex));
    }, flash);
  },

  patchSession: async (patch) => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      apply(await api.updateSession(snapshot.activeId, patch));
    }, flash);
  },

  resetSnapshot: async () => {
    const { flash, apply } = get();
    await guard(async () => {
      apply(await api.resetSnapshot());
      set({ sel: null, op: null, editMode: false });
      flash('스냅샷 초기화');
    }, flash);
  },

  // 다른 곳에서 연 메뉴는 세션 목록을 닫는다. 목록의 행에서 연 메뉴만 목록 위에 겹쳐 뜬다.
  openContext: (ctx) =>
    set((s) => ({ ctx, sessionList: ctx.kind === 'session' && ctx.fromList ? s.sessionList : null })),
  closeContext: () => set({ ctx: null, splitPreview: null }),
  openPalette: () =>
    set({ palette: true, paletteQuery: '', paletteSel: 0, ctx: null, sessionList: null }),
  closePalette: () => set({ palette: false }),
  setPaletteQuery: (paletteQuery) => set({ paletteQuery, paletteSel: 0 }),
  setPaletteSel: (paletteSel) => set({ paletteSel }),
  openPicker: (paneId) => set({ picker: { paneId }, ctx: null }),
  closePicker: () => set({ picker: null }),
  openNewFile: (paneId) => set({ newFile: { paneId }, ctx: null, picker: null }),
  closeNewFile: () => set({ newFile: null }),

  setMdPrefs: (patch) =>
    set((s) => {
      const mdPrefs = { ...s.mdPrefs, ...patch };
      savePrefs(mdPrefs);
      return { mdPrefs };
    }),
  openSettings: () => set({ settings: true, ctx: null, sessionList: null }),
  closeSettings: () => set({ settings: false }),
  setFileDrop: (fileDrop) => set({ fileDrop }),
  setConfirm: (confirm) => set({ confirm }),
  setResizeDraft: (resizeDraft) => set({ resizeDraft }),

  setLiveTitle: (paneId, title) =>
    set((s) => (s.liveTitles[paneId] === title ? s : { liveTitles: { ...s.liveTitles, [paneId]: title } })),

  clearLiveTitle: (paneId) =>
    set((s) => {
      if (!(paneId in s.liveTitles)) return s;
      const liveTitles = { ...s.liveTitles };
      delete liveTitles[paneId];
      return { liveTitles };
    }),

  setSplitPreview: (splitPreview) => set({ splitPreview }),

  setLiveCwd: (paneId, cwd) =>
    set((s) => (s.liveCwds[paneId] === cwd ? s : { liveCwds: { ...s.liveCwds, [paneId]: cwd } })),

  markAttention: (paneId) => {
    const { snapshot } = get();
    const session = snapshot?.sessions.find((x) => x.panes.some((p) => p.id === paneId));
    if (!session || session.id === snapshot?.activeId) return;
    set((s) => (s.attention[session.id] ? s : { attention: { ...s.attention, [session.id]: true } }));
  },

  openSessionList: (sessionList) => set({ sessionList, query: '', ctx: null }),
  closeSessionList: () => set({ sessionList: null }),
  openHelp: () => set({ help: true, ctx: null, palette: false, sessionList: null }),
  closeHelp: () => set({ help: false }),

  setResuming: (paneId, kind) =>
    set((s) => {
      if (kind ? s.resuming[paneId] === kind : !(paneId in s.resuming)) return s;
      const resuming = { ...s.resuming };
      if (kind) resuming[paneId] = kind;
      else delete resuming[paneId];
      return { resuming };
    }),

  resetTrackWeights: async () => {
    const { snapshot, flash, apply } = get();
    if (!snapshot) return;
    await guard(async () => {
      apply(await api.resetTrackWeights(snapshot.activeId));
      flash('창 크기를 균등하게');
    }, flash);
  },

  closeOverlays: () =>
    set({
      ctx: null,
      splitPreview: null,
      picker: null,
      newFile: null,
      newSession: false,
      settings: false,
      palette: false,
      confirm: null,
      op: null,
      mergeSet: null,
      mergeVerdict: null,
      dragMerge: false,
      renamingPane: null,
      renamingSession: null,
      sessionList: null,
      help: false,
    }),
}));

// ── 셀렉터 ───────────────────────────────────────────────

export function activeSession(snapshot: Snapshot | null): Session | null {
  if (!snapshot) return null;
  return snapshot.sessions.find((s) => s.id === snapshot.activeId) ?? snapshot.sessions[0] ?? null;
}

export function activePanes(snapshot: Snapshot | null): Pane[] {
  return activeSession(snapshot)?.panes ?? [];
}

/**
 * 전체화면으로 보고 있는 창. 대상이 사라졌거나 빈 블럭이면 `null`.
 *
 * Rust 도 같은 정리를 하지만(`fix_full_pane`), 화면은 어떤 스냅샷을 받아도
 * 빈 화면이 되지 않아야 하므로 여기서도 한 번 더 확인한다.
 */
export function fullPane(session: Session | null): Pane | null {
  if (!session?.fullPaneId) return null;
  return session.panes.find((p) => p.id === session.fullPaneId && p.kind !== 'empty') ?? null;
}

/** 창을 지정하지 않고 전체화면을 눌렀을 때의 대상 — 고른 창, 없으면 하나뿐인 창. */
function fullCandidate(session: Session, sel: string | null): string | null {
  const picked = session.panes.find((p) => p.id === sel && p.kind !== 'empty');
  if (picked) return picked.id;
  const open = session.panes.filter((p) => p.kind !== 'empty');
  return open.length === 1 ? open[0].id : null;
}

/** 저장되지 않은 변경이 있는 파일 패널 — 세션 구분 없이 전부. */
export function dirtyPanes(snapshot: Snapshot | null): { session: Session; pane: Pane }[] {
  if (!snapshot) return [];
  return snapshot.sessions.flatMap((session) =>
    session.panes.filter((pane) => pane.dirty && pane.path).map((pane) => ({ session, pane })),
  );
}

/** 저장 시각을 디자인의 `HH:MM 기록` 형태로. */
export function formatSavedAt(epoch: number | null | undefined): string {
  if (!epoch) return '변경 없음';
  const d = new Date(epoch * 1000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm} 기록`;
}
