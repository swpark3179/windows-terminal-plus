import { describe, expect, it } from 'vitest';
import type { Pane } from '../state/types';
import { headingText, paneHeading, shortenHome, splitPath } from './paneTitle';

const HOME = 'C:\\Users\\me';

function term(over: Partial<Pane> = {}): Pane {
  return {
    id: 'p1',
    kind: 'term',
    title: 'pwsh · 새 터미널',
    r: 1,
    c: 1,
    rs: 1,
    cs: 1,
    zoom: 14,
    alive: true,
    dirty: false,
    ...over,
  };
}

describe('홈 줄이기', () => {
  it('홈과 그 아래를 ~ 로 — 대소문자 · 구분자와 무관하게, 원래 구분자는 그대로', () => {
    expect(shortenHome('C:\\Users\\me', HOME)).toBe('~');
    expect(shortenHome('c:\\users\\ME\\work\\rterm', HOME)).toBe('~\\work\\rterm');
    expect(shortenHome('C:/Users/me/work', HOME)).toBe('~/work');
    expect(shortenHome('C:\\Users\\me\\', `${HOME}\\`)).toBe('~');
  });

  it('홈과 이름만 겹치는 폴더는 줄이지 않는다', () => {
    expect(shortenHome('C:\\Users\\meow', HOME)).toBe('C:\\Users\\meow');
    expect(shortenHome('D:\\work', HOME)).toBe('D:\\work');
    expect(shortenHome('/home/u', '')).toBe('/home/u');
  });
});

describe('경로 나누기', () => {
  it('마지막 폴더와 그 앞을 나눈다', () => {
    expect(splitPath('C:\\work\\rterm', HOME)).toEqual({ parent: 'C:\\work\\', leaf: 'rterm' });
    expect(splitPath('C:\\Users\\me\\src\\api\\', HOME)).toEqual({ parent: '~\\src\\', leaf: 'api' });
    expect(splitPath('/home/u/project', HOME)).toEqual({ parent: '/home/u/', leaf: 'project' });
  });

  it('루트는 그 자체가 마지막 폴더다', () => {
    expect(splitPath('C:\\', HOME)).toEqual({ parent: '', leaf: 'C:\\' });
    expect(splitPath('/', HOME)).toEqual({ parent: '', leaf: '/' });
    expect(splitPath(HOME, HOME)).toEqual({ parent: '', leaf: '~' });
    expect(splitPath('C:\\work', HOME)).toEqual({ parent: 'C:\\', leaf: 'work' });
  });
});

describe('창 제목줄', () => {
  it('터미널은 지금 폴더가 기본이다 — 방금 알려 준 폴더가 스냅샷의 폴더보다 먼저', () => {
    const h = paneHeading(term({ cwd: 'C:\\old' }), { liveCwd: 'C:\\Users\\me\\work', home: HOME });
    expect(h.main).toEqual({ kind: 'path', parent: '~\\', leaf: 'work' });
    expect(headingText(h)).toBe('~\\work');
    expect(h.tooltip).toBe('C:\\Users\\me\\work');

    const fromSnapshot = paneHeading(term({ cwd: 'C:\\old' }), { home: HOME });
    expect(headingText(fromSnapshot)).toBe('C:\\old');
  });

  it('셸 제목은 폴더가 말하지 않는 것이 있을 때만 흐리게 덧붙인다', () => {
    const cwd = 'C:\\Users\\me\\work';
    const with_ = (liveTitle: string) => paneHeading(term(), { liveCwd: cwd, liveTitle, home: HOME }).sub;
    expect(with_('✳ 테스트 고치는 중')).toBe('✳ 테스트 고치는 중');
    expect(with_('C:\\Program Files\\PowerShell\\7\\pwsh.exe')).toBeNull();
    expect(with_('관리자: C:\\Users\\me\\work')).toBeNull();
    expect(with_('me@box: ~\\work')).toBeNull();
  });

  it('폴더를 모르면 셸 제목, 그것도 없으면 창 이름', () => {
    expect(headingText(paneHeading(term(), { liveTitle: 'ssh deploy@stg', home: HOME }))).toBe(
      'ssh deploy@stg',
    );
    expect(headingText(paneHeading(term(), { home: HOME }))).toBe('pwsh · 새 터미널');
  });

  it('사용자가 붙인 제목이 먼저고, 폴더는 보조 문구로 남는다', () => {
    const h = paneHeading(term({ customTitle: '  API 서버 ' }), {
      liveCwd: 'C:\\Users\\me\\api',
      liveTitle: 'npm run dev',
      home: HOME,
    });
    expect(h.main).toEqual({ kind: 'text', text: 'API 서버' });
    expect(h.sub).toBe('~\\api');
    expect(h.tooltip).toBe('API 서버\nC:\\Users\\me\\api\nnpm run dev');
  });

  it('파일 창은 파일 이름이 기본, 제목을 붙이면 파일 이름이 보조 문구', () => {
    const md: Pane = { ...term(), kind: 'md', title: 'README.md', path: 'C:\\work\\README.md' };
    expect(paneHeading(md, { home: HOME })).toEqual({
      main: { kind: 'text', text: 'README.md' },
      sub: null,
      tooltip: 'C:\\work\\README.md',
    });
    const named = paneHeading({ ...md, customTitle: '설계 노트' }, { home: HOME });
    expect(named.main).toEqual({ kind: 'text', text: '설계 노트' });
    expect(named.sub).toBe('README.md');
  });

  it('프로그램이 정한 폴더 문자열도 다듬어서 싣는다', () => {
    const h = paneHeading(term(), { liveCwd: 'C:\\evil\u202Egnp.exe', home: HOME });
    expect(headingText(h)).toBe('C:\\evilgnp.exe');
  });
});
