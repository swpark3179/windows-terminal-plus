/**
 * Rust 명령을 타입 붙여 감싼 얇은 층. 프론트엔드는 여기 밖에서 `invoke` 를 직접 부르지 않는다.
 */

import { Channel, invoke } from '@tauri-apps/api/core';
import {
  readText as pluginReadText,
  writeText as pluginWriteText,
} from '@tauri-apps/plugin-clipboard-manager';
import type {
  Boot,
  Defaults,
  FileEntry,
  ImageDoc,
  TrackAxis,
  MdMode,
  MergeResult,
  MergeVerdict,
  Launch,
  NewFileKind,
  Probed,
  Revealed,
  SaveResult,
  SessionPatch,
  Snapshot,
  SpawnResult,
  SplitDir,
  SplitResult,
} from '../state/types';

export const bootApp = () => invoke<Boot>('app_boot');
export const flushSnapshot = () => invoke<number>('snapshot_flush');
export const resetSnapshot = () => invoke<Snapshot>('snapshot_reset');
/** 세션 탭을 따로 한 줄로 펼칠지, 타이틀바 안에 둘지 (Ctrl+B). 스냅샷에 남는다. */
export const setTabsOpen = (open: boolean) => invoke<number>('set_tabs_open', { open });
/** 설치된 터미널과 관리자 창 도구를 다시 훑는다 (설정의 `다시 찾기`). */
export const refreshProfiles = () => invoke<Probed>('profiles_refresh');
/** 앱 전체 기본값 — 새 세션의 터미널 종류 · 권한, 관리자 창 도구, 위험 안내 확인. */
export const updateDefaults = (defaults: Defaults) => invoke<Snapshot>('defaults_update', { defaults });

// ── 세션 ────────────────────────────────────────────────
/**
 * 만들기 창에서 받은 이름으로 세션을 만든다. 비워 두면 Rust 가 `새 세션 N` 으로 짓는다.
 * `launch` 는 그 세션의 기본 터미널이 되고 첫 터미널도 그것으로 뜬다. 없으면 앱 기본값.
 */
export const createSession = (name?: string, launch?: Launch) =>
  invoke<Snapshot>('session_create', { name, launch });
export const duplicateSession = (sessionId: string) =>
  invoke<Snapshot>('session_duplicate', { sessionId });
export const deleteSession = (sessionId: string) => invoke<Snapshot>('session_delete', { sessionId });
export const activateSession = (sessionId: string) =>
  invoke<Snapshot>('session_activate', { sessionId });
export const updateSession = (sessionId: string, patch: SessionPatch) =>
  invoke<Snapshot>('session_update', { sessionId, patch });
/** 탭을 끌어 놓은 자리(`toIndex`)로 세션을 옮긴다. */
export const moveSession = (sessionId: string, toIndex: number) =>
  invoke<Snapshot>('session_move', { sessionId, toIndex });

// ── 레이아웃 ─────────────────────────────────────────────
export const splitPane = (sessionId: string, paneId: string, dir: SplitDir) =>
  invoke<SplitResult>('layout_split', { sessionId, paneId, dir });

/** 드래그 중 매 hover 마다 호출. 상태를 바꾸지 않는다. */
export const checkMerge = (sessionId: string, paneIds: string[]) =>
  invoke<MergeVerdict>('layout_merge_check', { sessionId, paneIds });

export const mergePanes = (sessionId: string, paneIds: string[]) =>
  invoke<MergeResult>('layout_merge', { sessionId, paneIds });

export const swapPanes = (sessionId: string, a: string, b: string) =>
  invoke<Snapshot>('layout_swap', { sessionId, a, b });

/** 경계 드래그가 끝났을 때 새 트랙 몫을 기록한다. */
export const setTrackWeights = (sessionId: string, axis: TrackAxis, weights: number[]) =>
  invoke<Snapshot>('layout_set_weights', { sessionId, axis, weights });

export const resetTrackWeights = (sessionId: string) =>
  invoke<Snapshot>('layout_reset_weights', { sessionId });

export const closePane = (sessionId: string, paneId: string) =>
  invoke<Snapshot>('pane_close', { sessionId, paneId });

/**
 * 빈 블럭을 터미널로. 터미널을 나눠 생긴 블럭이면 어느 폴더에서 뜰지는 Rust 가 정한다
 * (나눠 준 터미널의 지금 폴더 — `commands::layout::pane_open_terminal`).
 *
 * `launch` 를 주지 않으면 Rust 가 고른다 — 나눠 준 터미널의 셸, 아니면 세션 기본값.
 */
export const openTerminalPane = (sessionId: string, paneId: string, launch?: Launch) =>
  invoke<Snapshot>('pane_open_terminal', { sessionId, paneId, launch });

/** 아직 셸이 돌지 않는 터미널 창의 셸 · 권한을 바꾼다 (관리자 창을 사용자 모드로 열기). */
export const setPaneLaunch = (sessionId: string, paneId: string, launch: Launch) =>
  invoke<Snapshot>('pane_set_launch', { sessionId, paneId, launch });

export const setPaneZoom = (sessionId: string, paneId: string, zoom: number) =>
  invoke<Snapshot>('pane_set_zoom', { sessionId, paneId, zoom });

/** 창 하나만 세션 영역 가득 보여 준다. `null` 이면 창 모드(격자)로 돌아간다. */
export const setPaneFull = (sessionId: string, paneId: string | null) =>
  invoke<Snapshot>('pane_set_full', { sessionId, paneId });

export const setPaneMdMode = (sessionId: string, paneId: string, mode: MdMode) =>
  invoke<Snapshot>('pane_set_md_mode', { sessionId, paneId, mode });

/** 창 제목을 바꾼다. `null`·빈 값이면 기본 표시(pwd · 파일 이름)로. 다듬기는 Rust 가 한다. */
export const setPaneCustomTitle = (sessionId: string, paneId: string, title: string | null) =>
  invoke<Snapshot>('pane_set_custom_title', { sessionId, paneId, title });

export const setPaneHeaderHidden = (sessionId: string, paneId: string, hidden: boolean) =>
  invoke<Snapshot>('pane_set_header_hidden', { sessionId, paneId, hidden });

/** 세션의 모든 창 제목줄을 한꺼번에 숨기거나 보인다. */
export const setSessionHeadersHidden = (sessionId: string, hidden: boolean) =>
  invoke<Snapshot>('session_set_headers_hidden', { sessionId, hidden });

// ── 터미널 ───────────────────────────────────────────────
/**
 * 터미널 화면을 연다 — 이미 돌고 있는 셸이면 다시 붙고, 없으면 새로 띄운다.
 * `onData` 채널로 raw 바이트가 흘러온다.
 * xterm 이 이미 살아 있을 때만 불러야 한다 — ConPTY 가 시작 직후 커서 위치를 묻는다.
 *
 * `elevate` 는 "사용자가 이번 실행에서 이 관리자 창을 직접 열었다" 는 뜻이다. 아니면 Rust 가 관리자
 * 셸을 띄우지 않고 `held` 로 답한다 — 앱을 다시 켤 때 UAC 창이 한꺼번에 뜨지 않게.
 */
export const openPty = (
  sessionId: string,
  paneId: string,
  cols: number,
  rows: number,
  onData: Channel<ArrayBuffer>,
  elevate = false,
) => invoke<SpawnResult>('pty_open', { sessionId, paneId, cols, rows, onData, elevate });

/** xterm 이 사라질 때 출력 채널만 뗀다. 셸은 계속 돈다. */
export const detachPty = (paneId: string) => invoke<void>('pty_detach', { paneId });

export const writePty = (paneId: string, data: string) => invoke<void>('pty_write', { paneId, data });
export const resizePty = (paneId: string, cols: number, rows: number) =>
  invoke<void>('pty_resize', { paneId, cols, rows });

/**
 * 스크롤백을 버린다. **화면 쪽 `Terminal.clear()` 과 짝으로 불러야 한다** —
 * Rust 버퍼를 그대로 두면 세션을 다녀올 때 방금 버린 줄이 되살아난다.
 */
export const clearPtyScrollback = (paneId: string) => invoke<void>('pty_clear', { paneId });

// ── 파일 ─────────────────────────────────────────────────
export const listFiles = (cwd: string) => invoke<FileEntry[]>('fs_list', { cwd });

/** 이미지는 스냅샷에 담지 않고 열 때마다 읽어 온다. */
export const readImage = (path: string) => invoke<ImageDoc>('fs_read_image', { path });

export const setPaneImageZoom = (sessionId: string, paneId: string, zoom: number | null) =>
  invoke<void>('pane_set_image_zoom', { sessionId, paneId, zoom });
export const openFilePane = (sessionId: string, paneId: string, path: string) =>
  invoke<Snapshot>('pane_open_file', { sessionId, paneId, path });

/**
 * 세션 폴더 아래에 새 파일을 만들어 그 자리에서 연다.
 * 만들기와 열기가 한 명령인 이유는 `commands/files.rs` 에 적어 두었다.
 */
export const createFilePane = (
  sessionId: string,
  paneId: string,
  name: string,
  kind: NewFileKind,
) => invoke<Snapshot>('pane_create_file', { sessionId, paneId, name, kind });
export const setPaneContent = (sessionId: string, paneId: string, content: string) =>
  invoke<void>('pane_set_content', { sessionId, paneId, content });
export const savePane = (sessionId: string, paneId: string) =>
  invoke<SaveResult>('pane_save', { sessionId, paneId });

// ── 하이퍼링크 ───────────────────────────────────────────
/**
 * 터미널이 그린 주소를 OS 기본 브라우저로 넘긴다.
 *
 * 웹뷰의 `window.open` 은 Tauri(WebView2)에서 무엇을 열지 앱이 정하지 않는다 — 막히거나 앱이
 * 다루지 않는 팝업이 뜬다. 주소 검사도 Rust 에서 한다 (`commands/link.rs`).
 */
export const openExternalUrl = (url: string) => invoke<void>('link_open', { url });

// ── 탐색기 ───────────────────────────────────────────────
/**
 * 이 터미널이 서 있는 폴더를 파일 탐색기로 연다 (창 메뉴의 `탐색기로 열기`).
 *
 * 어느 폴더인지는 Rust 가 정한다 — 셸이 지금 알려 주고 있는 값이 먼저이고, 없으면 창에 적힌
 * 폴더, 세션 폴더 순으로 물러난다. 폴더 문자열은 화면 속 프로그램이 정할 수 있으므로 검사도
 * 그쪽에서 한다 (`commands/reveal.rs`).
 */
export const revealPaneCwd = (paneId: string) => invoke<Revealed>('pane_reveal_cwd', { paneId });

// ── 클립보드 ─────────────────────────────────────────────
//
// 웹뷰의 `navigator.clipboard` 는 WebView2 에서 권한·사용자 제스처 사정으로 조용히 실패한다.
// 진짜 Win32 클립보드는 Rust 쪽 플러그인으로만 다루고, 브라우저 API 는 `pnpm dev` 를
// 그냥 브라우저로 열었을 때와 테스트를 위한 뒷길로만 남긴다.

/**
 * 시스템 클립보드의 텍스트.
 *
 * 클립보드가 비었거나 그림만 들어 있으면 플러그인이 오류를 던진다 — 사용자에게 보일 만한
 * 사건이 아니므로 빈 문자열로 갈음한다.
 */
export async function readClipboardText(): Promise<string> {
  try {
    return (await pluginReadText()) ?? '';
  } catch {
    try {
      return (await navigator.clipboard?.readText()) ?? '';
    } catch {
      return '';
    }
  }
}

/** 시스템 클립보드에 텍스트를 쓴다. 두 길 모두 막히면 호출부가 알 수 있도록 throw 한다. */
export async function writeClipboardText(text: string): Promise<void> {
  try {
    await pluginWriteText(text);
  } catch (e) {
    const fallback = navigator.clipboard?.writeText;
    if (!fallback) throw e;
    await fallback.call(navigator.clipboard, text);
  }
}

export { Channel };
