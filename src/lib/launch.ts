/**
 * 터미널 종류 · 권한(`Launch`)을 다루는 작은 규칙들.
 *
 * 무엇이 뜰지는 Rust 가 정한다(`commands::layout::default_launch_for`, `Session::launch_of`). 여기 있는
 * 것은 같은 규칙으로 **버튼에 이름을 미리 적기** 위한 사본이다 — 열 때는 늘 Rust 의 판정이 이긴다.
 */

import type {
  Defaults,
  ElevationAvailability,
  ElevationInfo,
  Launch,
  Pane,
  ProfileInfo,
  Session,
  Shell,
} from '../state/types';
import { SHELL_LABELS } from '../state/types';

/** 짧은 이름 — Rust `Shell::label` 과 같다. 창 제목 `pwsh · 새 터미널` 의 앞부분. */
const SHORT: Record<Shell, string> = {
  pwsh: 'pwsh',
  powershell: 'powershell',
  cmd: 'cmd',
  wsl: 'wsl',
  gitbash: 'bash',
  ssh: 'ssh',
};

export const FALLBACK_DEFAULTS: Defaults = {
  launch: { shell: 'pwsh' },
  elevationBackend: 'auto',
  elevationAck: false,
};

/** 말이 되지 않는 조합을 걷어 낸다 (Rust `Launch::normalized`). */
export function normalizeLaunch(l: Launch): Launch {
  const distro = l.shell === 'wsl' ? l.distro?.trim() || null : null;
  const elevated = l.shell !== 'ssh' && !!l.elevated;
  return { shell: l.shell, distro, elevated };
}

/** 이 세션에서 "터미널 열기" 를 누르면 뜨는 것 (Rust `Session::default_launch`). */
export function sessionLaunch(session: Session): Launch {
  return normalizeLaunch({ shell: session.shell, distro: session.distro, elevated: session.elevated });
}

/** 이 터미널 창의 셸 · 권한 (Rust `Session::launch_of`). 옛 창은 세션 셸을 사용자 권한으로. */
export function paneLaunch(session: Session, pane: Pane): Launch {
  if (pane.launch) return normalizeLaunch(pane.launch);
  return { ...sessionLaunch(session), elevated: false };
}

/**
 * 이 빈 블럭의 "터미널 열기" 가 띄울 것 (Rust `default_launch_for`).
 *
 * 나눠 생긴 블럭은 나눠 준 터미널의 **셸** 을 따르고, 권한은 늘 세션 기본값이다.
 */
export function defaultLaunchFor(session: Session, paneId: string): Launch {
  const fallback = sessionLaunch(session);
  const inherited = session.panes.find((p) => p.id === paneId)?.splitFrom?.launch;
  if (!inherited) return fallback;
  return normalizeLaunch({ ...inherited, elevated: fallback.elevated });
}

/** 같은 터미널 종류인가 — 권한은 보지 않는다. */
export function sameTerminal(a: Launch, b: Launch): boolean {
  return a.shell === b.shell && (a.distro ?? null) === (b.distro ?? null);
}

/** 이 셸에 해당하는 감지 항목. WSL 기본 배포판(`distro` 없음)은 기본 배포판 줄이다. */
export function profileFor(profiles: ProfileInfo[], launch: Launch): ProfileInfo | undefined {
  const exact = profiles.find((p) => sameTerminal(p.launch, launch));
  if (exact || launch.shell !== 'wsl' || launch.distro) return exact;
  return profiles.find((p) => p.launch.shell === 'wsl' && p.defaultDistro) ??
    profiles.find((p) => p.launch.shell === 'wsl');
}

/** 짧은 이름 — WSL 배포판을 골랐으면 그 이름 (Rust `Launch::label`). */
export function shortLabel(launch: Launch): string {
  if (launch.shell === 'wsl' && launch.distro) return launch.distro;
  return SHORT[launch.shell];
}

/** 목록·설정에 보일 이름. 이 PC 에서 찾은 것이면 그 이름, 아니면 셸 이름. */
export function launchName(profiles: ProfileInfo[], launch: Launch): string {
  const found = profileFor(profiles, launch);
  if (found) return found.label;
  if (launch.shell === 'wsl' && launch.distro) return `${launch.distro} · WSL`;
  return SHELL_LABELS[launch.shell];
}

export interface TerminalOption {
  key: string;
  label: string;
  /** 권한은 빠져 있다. */
  launch: Launch;
  /** 이 PC 에서 찾지 못했다 — 세션에 적혀 있어서 보여 줄 뿐이다. */
  missing?: boolean;
}

/**
 * select 에 늘어놓을 터미널. 지금 값이 감지 목록에 없으면(그 PC 에서 지웠다) 맨 앞에 따로 둔다 —
 * 그러지 않으면 select 가 엉뚱한 첫 항목을 보이고, 저장하면 값이 몰래 바뀐다.
 */
export function terminalOptions(
  profiles: ProfileInfo[],
  current: Launch,
  opts: { ssh?: boolean } = {},
): TerminalOption[] {
  const list: TerminalOption[] = profiles
    .filter((p) => opts.ssh !== false || p.launch.shell !== 'ssh')
    .map((p) => ({ key: p.id, label: p.label, launch: normalizeLaunch(p.launch) }));
  if (!profileFor(profiles, current) && (opts.ssh !== false || current.shell !== 'ssh')) {
    list.unshift({
      key: `missing:${current.shell}:${current.distro ?? ''}`,
      label: `${launchName([], current)} · 이 PC 에서 찾지 못함`,
      launch: { ...normalizeLaunch(current), elevated: false },
      missing: true,
    });
  }
  return list;
}

/** select 의 지금 값. */
export function optionKey(options: TerminalOption[], profiles: ProfileInfo[], current: Launch): string {
  const found = profileFor(profiles, current);
  const hit = options.find((o) => (found ? o.key === found.id : sameTerminal(o.launch, current)));
  return hit?.key ?? options[0]?.key ?? '';
}

/** 고른 도구 설정으로 관리자 창을 띄울 수 있는가. 감지 결과가 없으면(테스트·브라우저) 못 띄운다. */
export function elevationVerdict(
  elevation: ElevationInfo | null,
  defaults: Defaults | undefined,
): ElevationAvailability {
  if (!elevation) return { ok: false, reason: '관리자 창을 띄울 도구를 아직 찾지 못했습니다' };
  const backend = defaults?.elevationBackend ?? 'auto';
  return elevation.backends[backend] ?? { ok: false, reason: '알 수 없는 도구 설정' };
}

/** 앱이 관리자이거나 이 창을 관리자로 열었다 — 제목줄 배지를 단다. */
export function isAdminPane(session: Session, pane: Pane, elevation: ElevationInfo | null): boolean {
  if (pane.kind !== 'term') return false;
  return !!elevation?.appElevated || !!paneLaunch(session, pane).elevated;
}

/** 지금 도구의 이름 — 상태 줄에 쓴다. */
export function toolName(v: ElevationAvailability, appElevated: boolean): string {
  if (appElevated) return '앱이 관리자로 실행 중';
  if (!v.ok) return '사용할 수 없음';
  return v.tool === 'sudo' ? '윈도우 sudo (인라인)' : 'gsudo';
}
