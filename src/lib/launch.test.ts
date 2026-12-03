/**
 * 터미널 종류 · 권한 규칙의 화면 쪽 사본 — Rust `default_launch_for` · `Session::launch_of` 와 같아야 한다.
 */

import { describe, expect, it } from 'vitest';
import { makeProfiles, makeSnapshot, SPLIT_PANE, TERM_PANE, withSplitTerminal } from '../test/backend';
import {
  defaultLaunchFor,
  normalizeLaunch,
  optionKey,
  paneLaunch,
  profileFor,
  shortLabel,
  terminalOptions,
} from './launch';

describe('defaultLaunchFor', () => {
  it('나눠 생긴 블럭은 나눠 준 터미널의 셸을 따른다', () => {
    const session = withSplitTerminal().sessions[0];
    session.panes.find((p) => p.id === SPLIT_PANE)!.splitFrom!.launch = { shell: 'wsl', distro: 'Debian' };
    expect(defaultLaunchFor(session, SPLIT_PANE)).toEqual({ shell: 'wsl', distro: 'Debian', elevated: false });
  });

  it('권한은 물려받지 않고 늘 세션 기본값이다', () => {
    const session = withSplitTerminal().sessions[0];
    // Rust 는 나눌 때 권한을 빼고 적지만, 혹시 적혀 와도 화면이 관리자로 약속하지 않는다.
    session.panes.find((p) => p.id === SPLIT_PANE)!.splitFrom!.launch = { shell: 'cmd', elevated: true };
    expect(defaultLaunchFor(session, SPLIT_PANE).elevated).toBe(false);

    session.elevated = true;
    expect(defaultLaunchFor(session, SPLIT_PANE)).toEqual({ shell: 'cmd', distro: null, elevated: true });
  });

  it('나눠 생긴 블럭이 아니면 세션 기본값', () => {
    const session = makeSnapshot().sessions[0];
    session.shell = 'gitbash';
    expect(defaultLaunchFor(session, 'p-empty')).toEqual({ shell: 'gitbash', distro: null, elevated: false });
  });
});

describe('paneLaunch', () => {
  it('옛 스냅샷의 창(적힌 것 없음)은 세션 셸을 사용자 권한으로 본다', () => {
    const session = makeSnapshot().sessions[0];
    session.shell = 'cmd';
    session.elevated = true;
    const term = session.panes.find((p) => p.id === TERM_PANE)!;
    expect(paneLaunch(session, term)).toEqual({ shell: 'cmd', distro: null, elevated: false });
  });
});

describe('normalizeLaunch', () => {
  it('말이 되지 않는 조합을 걷어 낸다', () => {
    expect(normalizeLaunch({ shell: 'ssh', elevated: true, distro: 'x' })).toEqual({
      shell: 'ssh',
      distro: null,
      elevated: false,
    });
    expect(normalizeLaunch({ shell: 'wsl', distro: '  ' }).distro).toBeNull();
  });
});

describe('감지 목록', () => {
  const profiles = makeProfiles();

  it('WSL 기본 배포판(배포판 없음)은 기본 배포판 줄이다', () => {
    expect(profileFor(profiles, { shell: 'wsl' })?.id).toBe('wsl:Ubuntu');
    expect(profileFor(profiles, { shell: 'wsl', distro: 'Debian' })?.id).toBe('wsl:Debian');
  });

  it('짧은 이름은 창 제목과 같다', () => {
    expect(shortLabel({ shell: 'gitbash' })).toBe('bash');
    expect(shortLabel({ shell: 'wsl', distro: 'Debian' })).toBe('Debian');
  });

  it('지금 값이 이 PC 에 없으면 따로 보여 준다 — select 가 몰래 다른 값을 고르지 않게', () => {
    const noGit = profiles.filter((p) => p.launch.shell !== 'gitbash');
    const options = terminalOptions(noGit, { shell: 'gitbash' });
    expect(options[0]).toMatchObject({ missing: true, label: 'Git Bash · 이 PC 에서 찾지 못함' });
    expect(optionKey(options, noGit, { shell: 'gitbash' })).toBe(options[0].key);
  });

  it('호스트를 받을 칸이 없는 곳에서는 SSH 를 뺀다', () => {
    expect(terminalOptions(profiles, { shell: 'pwsh' }, { ssh: false }).map((o) => o.key)).not.toContain('ssh');
  });
});
