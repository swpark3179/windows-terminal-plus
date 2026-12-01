/**
 * 창 제목줄에 무엇을 싣는가.
 *
 * 터미널은 **지금 서 있는 폴더(pwd)** 가 기본이다 — 창을 여럿으로 나눴을 때 어느 창이 어디서 도는지가
 * 가장 먼저 궁금한 것이기 때문이다. 사용자가 제목을 붙였으면 그것이 먼저고, 셸 통합이 없어 폴더를
 * 모르면(ssh 등) 셸이 OSC 0/2 로 알려 준 제목, 그것도 없으면 셸 이름(`pwsh · 새 터미널`)으로 물러난다.
 *
 * 폴더 문자열은 화면 속 프로그램이 정할 수 있으므로(`OSC 9;9` 는 누구나 찍는다) 셸 제목과 같은
 * 문(`sanitizeTerminalText`)을 지난다.
 */

import type { Pane } from '../state/types';
import { sanitizeTerminalText } from './termText';

/** 경로를 화면에 보일 때의 상한. 윈도우의 긴 경로(32k)를 다 실을 이유는 없다. */
const MAX_PATH_TEXT = 400;

/** 폴더를 두 부분으로 — 흐리게 잘려도 되는 앞부분과, 끝까지 남아야 하는 마지막 폴더. */
export interface PathParts {
  /** `~\work\` 처럼 구분자로 끝난다. 루트 자체면 빈 문자열. */
  parent: string;
  /** `rterm` · 루트면 `C:\` · `/` · `~`. */
  leaf: string;
}

const isSep = (ch: string) => ch === '/' || ch === '\\';

/** 비교용 — 구분자를 `/` 로, 끝 구분자를 떼고, 윈도우 경로면 대소문자를 무시한다. */
function norm(path: string): string {
  const flat = path.replace(/\\/g, '/').replace(/\/+$/, '');
  return /^[a-z]:/i.test(flat) ? flat.toLowerCase() : flat;
}

/** 홈 폴더를 `~` 로 줄인다. 원래 쓰인 구분자는 그대로 둔다. */
export function shortenHome(path: string, home: string): string {
  if (!home) return path;
  const h = norm(home);
  const p = norm(path);
  if (!h || h === '/') return path;
  if (p === h) return '~';
  if (p.startsWith(`${h}/`)) {
    // 홈의 길이만큼(끝 구분자 제외) 떼고 그 뒤는 손대지 않는다.
    const cut = home.replace(/[\\/]+$/, '').length;
    return `~${path.slice(cut)}`;
  }
  return path;
}

/** 홈을 줄인 뒤 마지막 폴더와 그 앞을 나눈다. */
export function splitPath(path: string, home: string): PathParts {
  let shown = shortenHome(path, home);
  // 끝 구분자는 떼되 루트(`C:\`, `/`)는 그대로 둔다.
  while (shown.length > 1 && isSep(shown[shown.length - 1]) && !/^[a-z]:[\\/]$/i.test(shown)) {
    shown = shown.slice(0, -1);
  }
  if (/^[a-z]:[\\/]?$/i.test(shown) || shown === '/' || shown === '~') {
    return { parent: '', leaf: shown };
  }
  let i = shown.length - 1;
  while (i >= 0 && !isSep(shown[i])) i -= 1;
  if (i < 0) return { parent: '', leaf: shown };
  return { parent: shown.slice(0, i + 1), leaf: shown.slice(i + 1) };
}

/**
 * 셸 제목이 폴더 말고 알려 주는 것이 있는가.
 *
 * pwsh·cmd 는 제목을 자기 실행 파일 경로로 두고, 많은 프롬프트가 제목에 폴더를 그대로 싣는다.
 * 둘 다 제목줄에 이미 있는 정보다 — `claude` 의 작업 이름, cmd 의 `npm run dev` 같은 것만 남긴다.
 */
function saysMoreThanPath(title: string, cwd: string, home: string): boolean {
  if (/\.exe$/i.test(title.trim())) return false;
  // 제목은 앞에 `관리자: ` 처럼 무엇이 붙어 오므로 드라이브 문자로 시작하지 않는다 — 대소문자는 늘 무시한다.
  const t = norm(title).toLowerCase();
  for (const form of [cwd, shortenHome(cwd, home)]) {
    const f = norm(form).toLowerCase();
    if (f && (t === f || t.includes(f))) return false;
  }
  return true;
}

export type HeadingMain =
  | { kind: 'path'; parent: string; leaf: string }
  | { kind: 'text'; text: string };

export interface PaneHeading {
  main: HeadingMain;
  /** 흐리게 덧붙이는 보조 문구 — 좁으면 먼저 잘린다. */
  sub: string | null;
  /** 잘려도 마우스를 올려 전체를 볼 수 있게. */
  tooltip: string;
}

export interface HeadingInputs {
  /** 셸이 방금 알려 준 폴더 (`pty://cwd`). 없으면 스냅샷의 `pane.cwd`. */
  liveCwd?: string | null;
  /** 셸이 OSC 0/2 로 알려 준 제목. */
  liveTitle?: string | null;
  /** `~` 로 줄일 홈 폴더. */
  home: string;
}

/** 창 제목줄에 실을 것. 순서는 사용자 제목 → 폴더 → 셸 제목 → 창 이름. */
export function paneHeading(pane: Pane, { liveCwd, liveTitle, home }: HeadingInputs): PaneHeading {
  const term = pane.kind === 'term';
  const custom = pane.customTitle?.trim() || null;
  const cwdRaw = term ? (liveCwd ?? pane.cwd ?? null) : null;
  const cwd = cwdRaw ? sanitizeTerminalText(cwdRaw, MAX_PATH_TEXT) || null : null;
  const shell = term && liveTitle ? sanitizeTerminalText(liveTitle) || null : null;

  const tips = [custom, cwd ?? pane.path ?? null, shell].filter((v): v is string => !!v);
  const tooltip = [...new Set(tips)].join('\n') || pane.title;

  if (custom) {
    const sub = cwd ? shortenHome(cwd, home) : term ? shell : pane.title;
    return { main: { kind: 'text', text: custom }, sub: sub && sub !== custom ? sub : null, tooltip };
  }
  if (cwd) {
    const sub = shell && saysMoreThanPath(shell, cwd, home) ? shell : null;
    return { main: { kind: 'path', ...splitPath(cwd, home) }, sub, tooltip };
  }
  return { main: { kind: 'text', text: shell ?? pane.title }, sub: null, tooltip };
}

/** 한 줄로 쓴 제목 — 상태바·메뉴 제목처럼 나눠 그릴 자리가 없는 곳. */
export function headingText(h: PaneHeading): string {
  return h.main.kind === 'path' ? `${h.main.parent}${h.main.leaf}` : h.main.text;
}
