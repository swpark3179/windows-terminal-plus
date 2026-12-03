import { useEffect, useLayoutEffect, useRef } from 'react';
import { defaultLaunchFor, elevationVerdict, profileFor, sameTerminal, shortLabel } from '../lib/launch';
import { useExitMotion } from '../lib/motion';
import { activeSession, useStore } from '../state/store';
import type { Launch, Pane, Session } from '../state/types';

/**
 * 빈 블럭의 "터미널 열기" — 본 버튼은 기본값으로 곧바로 열고, `⌄` 는 이 PC 의 터미널 목록을 연다.
 *
 * 기본값은 나눠 준 터미널의 셸, 아니면 세션 기본값이다(`lib/launch.ts` · Rust `default_launch_for`).
 * Ctrl+클릭은 같은 셸을 관리자로 연다(윈도우 터미널의 관례).
 */
export function TerminalOpenButton({ pane, session }: { pane: Pane; session: Session }) {
  const openTerminal = useStore((s) => s.openTerminal);
  const openTerminalMenu = useStore((s) => s.openTerminalMenu);
  const menuOpen = useStore((s) => s.terminalMenu?.paneId === pane.id);
  const launch = defaultLaunchFor(session, pane.id);
  const admin = !!launch.elevated;

  return (
    <div className="split-btn">
      <button
        className="empty-btn split-btn__main"
        title={`${admin ? '관리자로 ' : ''}${shortLabel(launch)} 열기 · Ctrl+클릭은 관리자로`}
        onClick={(e) => {
          e.stopPropagation();
          // Ctrl+클릭 — 같은 셸을 관리자로. 이미 관리자 기본값이면 그대로.
          const pick: Launch | undefined =
            e.ctrlKey && !admin && launch.shell !== 'ssh' ? { ...launch, elevated: true } : undefined;
          void openTerminal(pane.id, pick);
        }}
      >
        <span>▮ 터미널 열기</span>
        <span className="split-btn__shell">
          {admin && <span aria-label="관리자">🛡</span>}
          {shortLabel(launch)}
        </span>
      </button>
      <button
        className={`empty-btn split-btn__more${menuOpen ? ' is-on' : ''}`}
        aria-label="다른 터미널로 열기"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="다른 터미널로 열기 · 관리자로 열기"
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          openTerminalMenu(pane.id, { x: r.left, y: r.bottom + 4 });
        }}
      >
        ⌄
      </button>
    </div>
  );
}

/**
 * 이 PC 에 깔린 터미널 목록 — 빈 블럭의 `⌄` 와 우클릭 메뉴의 `다른 터미널로 열기…` 가 연다.
 *
 * 줄의 이름을 누르면 사용자 모드, 오른쪽 🛡 를 누르면 관리자로 연다. Ctrl+클릭도 관리자다.
 * 관리자 창을 띄울 도구가 없으면 🛡 를 흐리게 두고 까닭과 고치는 법을 보여 준다.
 */
export function TerminalMenu() {
  const menu = useStore((s) => s.terminalMenu);
  const snapshot = useStore((s) => s.snapshot);
  const profiles = useStore((s) => s.profiles);
  const elevation = useStore((s) => s.elevation);
  const close = useStore((s) => s.closeTerminalMenu);
  const openTerminal = useStore((s) => s.openTerminal);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const exitRef = useExitMotion(boxRef);

  const session = activeSession(snapshot);
  const pane = session?.panes.find((p) => p.id === menu?.paneId && p.kind === 'empty');

  // 창 밖을 누르거나 Esc — 닫는다.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [menu, close]);

  // 화면 밖으로 넘치면 안쪽으로 당긴다. 그리고 키보드로 고를 수 있게 첫 줄에 초점을 둔다.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!menu || !box) return;
    const r = box.getBoundingClientRect();
    if (r.right > window.innerWidth - 8) box.style.left = `${Math.max(8, window.innerWidth - r.width - 8)}px`;
    if (r.bottom > window.innerHeight - 8) box.style.top = `${Math.max(8, window.innerHeight - r.height - 8)}px`;
    box.querySelector<HTMLButtonElement>('.tmenu__name')?.focus();
  }, [menu]);

  // 그 빈 블럭이 그새 사라졌다(다른 곳에서 무엇을 열었다) — 목록도 걷는다.
  useEffect(() => {
    if (menu && !pane) close();
  }, [menu, pane, close]);

  if (!menu || !session || !pane) return null;

  const current = defaultLaunchFor(session, pane.id);
  const currentProfile = profileFor(profiles, current);
  const appElevated = !!elevation?.appElevated;
  const verdict = elevationVerdict(elevation, snapshot?.defaults);
  const adminOk = !appElevated && verdict.ok;
  const noSshHost = !session.sshHost.trim();

  const open = (launch: Launch, elevated: boolean) => {
    close();
    void openTerminal(pane.id, { ...launch, elevated });
  };

  /** ↑/↓ 로 줄을 옮긴다. 이름 칸끼리만 오간다 — 🛡 는 Tab 으로. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const names = [...(boxRef.current?.querySelectorAll<HTMLButtonElement>('.tmenu__name:not(:disabled)') ?? [])];
    const at = names.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? at + 1 : at - 1;
    names[(next + names.length) % names.length]?.focus();
  };

  return (
    <div
      className="menu tmenu"
      role="menu"
      aria-label="터미널 종류"
      ref={exitRef}
      style={{ left: menu.x, top: menu.y }}
      onKeyDown={onKeyDown}
    >
      <div className="menu__title">터미널 열기 · 이 PC 에서 찾은 것</div>
      {profiles.length === 0 && <div className="tmenu__empty">찾은 터미널이 없습니다</div>}
      {profiles.map((p) => {
        const isDefault = currentProfile ? currentProfile.id === p.id : sameTerminal(p.launch, current);
        const ssh = p.launch.shell === 'ssh';
        const blocked = ssh && noSshHost;
        return (
          <div className="tmenu__row" key={p.id}>
            <button
              className="menu__item tmenu__name"
              role="menuitem"
              disabled={blocked}
              title={blocked ? 'SSH 호스트를 세션 설정(Ctrl+,)에 먼저 입력하세요' : p.program}
              onClick={(e) => open(p.launch, e.ctrlKey && adminOk && !ssh)}
            >
              <span className="menu__icon">▮</span>
              <span className="menu__label">{p.label}</span>
              {isDefault && <span className="tmenu__tag">기본</span>}
            </button>
            {!ssh && !appElevated && (
              <button
                className="tmenu__admin"
                role="menuitem"
                aria-label={`${p.label} 관리자로 열기`}
                disabled={!adminOk}
                title={adminOk ? '관리자로 열기 · UAC 확인이 뜹니다' : verdict.reason ?? '관리자 창을 띄울 수 없습니다'}
                onClick={() => open(p.launch, true)}
              >
                🛡
              </button>
            )}
          </div>
        );
      })}
      <div className="tmenu__foot">
        {appElevated
          ? '앱이 관리자로 실행 중 · 모든 터미널이 관리자입니다'
          : adminOk
            ? '🛡 · Ctrl+클릭 = 관리자로 열기'
            : verdict.reason}
      </div>
    </div>
  );
}
