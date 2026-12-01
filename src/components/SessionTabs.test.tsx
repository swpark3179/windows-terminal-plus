/**
 * 세션 탭 — 전환 · 이름 바꾸기 · 닫기(우클릭 메뉴 · 확인) · 끌어 순서 바꾸기 · 자리 바꾸기(따로 한 줄 ·
 * 타이틀바) · 넘친 탭 넘겨 보기 · 세션 목록에서 연 메뉴.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', async () => {
  const { fakeInvoke } = await import('../test/backend');
  return {
    invoke: (cmd: string, args?: unknown) => fakeInvoke(cmd, args),
    Channel: class {
      onmessage: ((data: ArrayBuffer) => void) | null = null;
    },
  };
});
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu } from './ContextMenu';
import { SessionList } from './SessionList';
import { SessionTabs } from './SessionTabs';
import { useStore } from '../state/store';
import type { Snapshot } from '../state/types';
import {
  SECOND_SESSION,
  backend,
  makeDirtySnapshot,
  makeSnapshot,
  resetBackend,
  withTwoSessions,
} from '../test/backend';

const FIRST = 'ses_test';
const tab = (id: string) => document.querySelector(`[data-session="${id}"]`) as HTMLElement;

function setup(snapshot = withTwoSessions()) {
  backend.snapshot = snapshot;
  useStore.setState({
    snapshot,
    confirm: null,
    renamingSession: null,
    attention: {},
    sessionList: null,
    toast: null,
    ctx: null,
  });
  // 앱처럼 두 자리를 다 둔다 — `tabsOpen` 에 따라 한쪽만 그려진다.
  render(
    <>
      <div className="titlebar">
        <SessionTabs placement="title" />
      </div>
      <SessionTabs placement="row" />
      <SessionList />
      <ConfirmDialog />
      <ContextMenu />
    </>,
  );
}

/** 지금 떠 있는 우클릭 메뉴(퇴장 중인 복제본은 빼고). */
const menu = () => document.querySelector('.menu:not([data-exit])') as HTMLElement | null;

/** 떠 있는 메뉴에서 그 이름의 항목. */
function menuItem(label: string): HTMLElement {
  const item = Array.from(menu()?.querySelectorAll<HTMLElement>('.menu__item') ?? []).find(
    (el) => el.querySelector('.menu__label')?.textContent === label,
  );
  if (!item) throw new Error(`메뉴에 "${label}" 이 없다`);
  return item;
}

/** 탭을 우클릭해 `세션 삭제` 를 누른다 — 탭에서 세션을 닫는 유일한 길. */
function deleteFromTab(id: string) {
  fireEvent.contextMenu(tab(id), { clientX: 120, clientY: 20 });
  fireEvent.click(menuItem('세션 삭제'));
}

/** 세션 `n` 개 — 앞의 둘은 `withTwoSessions` 그대로, 나머지는 셸이 멈춘 복제. */
function withSessions(n: number): Snapshot {
  const snap = withTwoSessions();
  const base = snap.sessions[1];
  for (let i = snap.sessions.length; i < n; i++) {
    snap.sessions.push({
      ...base,
      id: `ses_${i}`,
      name: `세션 ${i}`,
      color: i,
      panes: base.panes.map((p) => ({ ...p, id: `${p.id}-${i}`, alive: false })),
    });
  }
  return snap;
}

/**
 * jsdom 은 배치를 하지 않으니 넘치는 탭 줄을 흉내 낸다 — 116px 탭이 120px 간격으로, 줄 폭은 `width`.
 * `scrollLeft` 를 바꾸면 탭 위치도 따라 움직인다.
 */
function fakeLayout(width: number) {
  const list = document.querySelector('.tabs__list') as HTMLElement;
  let scrollLeft = 0;
  const count = () => list.querySelectorAll('[data-session]').length;
  Object.defineProperties(list, {
    clientWidth: { configurable: true, get: () => width },
    scrollWidth: { configurable: true, get: () => Math.max(width, count() * 120 - 4) },
    scrollLeft: {
      configurable: true,
      get: () => scrollLeft,
      set: (v: number) => {
        scrollLeft = Math.max(0, Math.min(v, Math.max(0, count() * 120 - 4 - width)));
      },
    },
  });
  list.getBoundingClientRect = () => ({ left: 0, right: width, width }) as DOMRect;
  const place = () =>
    list.querySelectorAll<HTMLElement>('[data-session]').forEach((el, i) => {
      el.getBoundingClientRect = () =>
        ({ left: i * 120 - scrollLeft, right: i * 120 + 116 - scrollLeft, width: 116 }) as DOMRect;
    });
  place();
  // 다시 재게 한다 (실제로는 ResizeObserver · scroll 이벤트가 한다).
  fireEvent.scroll(list);
  return { list, place };
}

beforeEach(resetBackend);
afterEach(cleanup);

describe('세션 탭', () => {
  it('누르면 그 세션으로 간다', async () => {
    setup();
    fireEvent.mouseDown(tab(SECOND_SESSION), { button: 0 });
    fireEvent.mouseUp(window);
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(SECOND_SESSION));
    expect(tab(SECOND_SESSION)).toHaveAttribute('aria-selected', 'true');
  });

  it('더블클릭하면 제자리에서 이름을 고친다', async () => {
    setup();
    fireEvent.doubleClick(tab(FIRST));
    const input = screen.getByLabelText('세션 이름') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '새 이름' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(backend.lastArgs('session_update')).toEqual({ sessionId: FIRST, patch: { name: '새 이름' } }),
    );
    await waitFor(() => expect(tab(FIRST).textContent).toContain('새 이름'));
  });

  it('이름을 지운 채 확정해도 이름 없는 세션이 되지 않는다', () => {
    setup();
    fireEvent.doubleClick(tab(FIRST));
    const input = screen.getByLabelText('세션 이름');
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(backend.calls).not.toContain('session_update');
  });

  it('탭에는 닫기 단추가 없고 가운데 클릭으로도 닫히지 않는다 — 닫기는 우클릭 메뉴로만', () => {
    setup();
    expect(tab(FIRST).querySelector('button')).toBeNull();
    expect(tab(SECOND_SESSION).querySelector('button')).toBeNull();
    expect(screen.queryByLabelText(/닫기$/)).toBeNull();

    fireEvent.mouseDown(tab(SECOND_SESSION), { button: 1 });
    fireEvent(tab(SECOND_SESSION), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(useStore.getState().confirm).toBeNull();
    expect(backend.calls).not.toContain('session_delete');
    expect(tab(SECOND_SESSION)).toBeTruthy();

    // 메뉴의 `세션 삭제` 에는 가운데 클릭 안내가 더는 붙지 않는다.
    fireEvent.contextMenu(tab(SECOND_SESSION), { clientX: 120, clientY: 20 });
    expect(menuItem('세션 삭제').querySelector('.menu__shortcut')?.textContent).toBe('');
  });

  it('터미널이 돌고 있는 세션은 닫기 전에 묻는다', async () => {
    setup();
    deleteFromTab(SECOND_SESSION);
    expect(screen.getByText('세션을 삭제할까요?')).toBeInTheDocument();
    expect(backend.calls).not.toContain('session_delete');

    fireEvent.click(screen.getByText('취소'));
    expect(backend.calls).not.toContain('session_delete');

    deleteFromTab(SECOND_SESSION);
    fireEvent.click(screen.getByText('세션 삭제'));
    await waitFor(() => expect(backend.lastArgs('session_delete')).toEqual({ sessionId: SECOND_SESSION }));
    await waitFor(() => expect(tab(SECOND_SESSION)).toBeNull());
  });

  it('돌고 있는 것이 없으면 묻지 않고 닫는다', async () => {
    const snap = withTwoSessions();
    snap.sessions[1].panes[0].alive = false;
    setup(snap);
    deleteFromTab(SECOND_SESSION);
    await waitFor(() => expect(backend.lastArgs('session_delete')).toEqual({ sessionId: SECOND_SESSION }));
  });

  it('저장하지 않은 파일이 있으면 저장 · 버리기 · 취소를 묻는다', () => {
    const snap = withTwoSessions();
    snap.sessions[0].panes = makeDirtySnapshot().sessions[0].panes;
    setup(snap);
    deleteFromTab(FIRST);
    expect(screen.getByText('저장 후 삭제')).toBeInTheDocument();
    expect(screen.getByText('저장하지 않고 삭제')).toBeInTheDocument();
  });

  it('세션이 하나뿐이면 지울 수 없다', () => {
    setup(makeSnapshot());
    deleteFromTab(FIRST);
    expect(useStore.getState().toast).toBe('마지막 세션은 삭제할 수 없습니다');
    expect(backend.calls).not.toContain('session_delete');
  });

  it('끌어 놓으면 그 자리로 옮긴다 — 조금 움직인 것은 끌기가 아니다', async () => {
    setup();
    // jsdom 의 탭 상자는 모두 0 너비라 가운데가 x=0 이다 — 오른쪽으로 끌면 맨 끝 자리.
    fireEvent.mouseDown(tab(FIRST), { button: 0, clientX: 0 });
    fireEvent.mouseMove(window, { clientX: 2 });
    fireEvent.mouseUp(window);
    expect(backend.calls).not.toContain('session_move');

    fireEvent.mouseDown(tab(FIRST), { button: 0, clientX: 0 });
    fireEvent.mouseMove(window, { clientX: 40 });
    expect(tab(FIRST)).toHaveClass('tab--dragging');
    fireEvent.mouseUp(window);
    await waitFor(() => expect(backend.lastArgs('session_move')).toEqual({ sessionId: FIRST, toIndex: 1 }));
    await waitFor(() =>
      expect(useStore.getState().snapshot?.sessions.map((s) => s.id)).toEqual([SECOND_SESSION, FIRST]),
    );
  });

  it('⌃ 는 탭을 타이틀바로 올린다 — 세션 · ＋ 는 그대로 다 보인다', () => {
    setup();
    fireEvent.click(screen.getByLabelText('탭을 타이틀바로'));
    expect(document.querySelector('.tabs--row')).toBeNull();
    expect(backend.lastArgs('set_tabs_open')).toEqual({ open: false });

    const inTitle = document.querySelector('.titlebar .tabs--title') as HTMLElement;
    expect(Array.from(inTitle.querySelectorAll('[data-session]')).map((t) => t.getAttribute('data-session'))).toEqual(
      [FIRST, SECOND_SESSION],
    );
    expect(inTitle.querySelector('[aria-label="새 세션"]')).toBeTruthy();
    // 타이틀바에는 ⌃ 를 두지 않는다 — 자리가 좁다. 되돌리기는 Ctrl+B · 탭 우클릭 메뉴.
    expect(screen.queryByLabelText('탭을 타이틀바로')).toBeNull();
  });

  it('⌄ 는 세션 목록을 연다', () => {
    setup();
    fireEvent.click(screen.getByLabelText('세션 목록'));
    expect(useStore.getState().sessionList).not.toBeNull();
  });

  it('우클릭하면 그 세션으로 가서 세션 메뉴를 연다', async () => {
    setup();
    fireEvent.contextMenu(tab(SECOND_SESSION), { clientX: 120, clientY: 20 });
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(SECOND_SESSION));
    expect(document.querySelector('.menu__title')?.textContent).toBe('api · 서버');

    // 메뉴에서 탭 자리를 바꿀 수 있다.
    fireEvent.click(screen.getByText('탭을 타이틀바로 올리기'));
    expect(document.querySelector('.titlebar .tabs--title')).toBeTruthy();
    fireEvent.contextMenu(tab(FIRST), { clientX: 120, clientY: 20 });
    fireEvent.click(screen.getByText('탭을 따로 한 줄로 펼치기'));
    expect(document.querySelector('.tabs--row')).toBeTruthy();
  });
});

describe('넘치는 탭', () => {
  it('다 들어가면 ‹ › 가 없다', () => {
    setup(withSessions(2));
    fakeLayout(600);
    expect(screen.queryByLabelText('뒤쪽 탭 보기')).toBeNull();
    expect(screen.queryByLabelText('앞쪽 탭 보기')).toBeNull();
  });

  it('넘치면 ‹ › 가 나오고, › · ‹ 는 가려진 탭을 한 쪽씩 보여 준다', () => {
    setup(withSessions(6));
    // 300px 줄 — 탭 0·1 이 보이고 탭 2(240~356)가 잘린다.
    const { list } = fakeLayout(300);
    const prev = () => screen.getByLabelText('앞쪽 탭 보기') as HTMLButtonElement;
    const next = () => screen.getByLabelText('뒤쪽 탭 보기') as HTMLButtonElement;
    expect(prev().disabled).toBe(true);
    expect(next().disabled).toBe(false);

    // 잘린 탭 2 가 왼쪽 끝에 통째로 선다.
    fireEvent.click(next());
    expect(list.scrollLeft).toBe(240);
    expect(prev().disabled).toBe(false);

    // 끝까지 가면 › 가 흐려진다.
    fireEvent.click(next());
    expect(list.scrollLeft).toBe(6 * 120 - 4 - 300);
    expect(next().disabled).toBe(true);

    fireEvent.click(prev());
    fireEvent.click(prev());
    expect(list.scrollLeft).toBe(0);
    expect(prev().disabled).toBe(true);
  });

  it('고른 탭이 가려져 있으면 보이는 자리로 끌려 온다 — 넘쳐도 ＋ 는 그대로', async () => {
    setup(withSessions(6));
    const { list } = fakeLayout(300);
    await act(() => useStore.getState().activateSession('ses_5'));
    // 탭 5(600~716)가 오른쪽 끝에.
    expect(list.scrollLeft).toBe(716 - 300);
    expect(screen.getByLabelText('새 세션')).toBeInTheDocument();
  });

  it('가려진 탭에 알림이 오면 그쪽 화살표에 점이 찍힌다', () => {
    setup(withSessions(6));
    fakeLayout(300);
    const next = () => screen.getByLabelText('뒤쪽 탭 보기');
    expect(next()).not.toHaveClass('tabs__scroll--alert');

    // 탭 5 는 오른쪽에 가려져 있다.
    act(() => useStore.setState({ attention: { ses_5: true } }));
    expect(next()).toHaveClass('tabs__scroll--alert');
    expect(screen.getByLabelText('앞쪽 탭 보기')).not.toHaveClass('tabs__scroll--alert');

    // 넘겨서 보이게 되면 점이 빠진다.
    fireEvent.click(next());
    fireEvent.click(next());
    expect(next()).not.toHaveClass('tabs__scroll--alert');
  });

  it('타이틀바 안에서도 같다', () => {
    setup({ ...withSessions(6), tabsOpen: false });
    const { list } = fakeLayout(300);
    expect(list.closest('.titlebar')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('뒤쪽 탭 보기'));
    expect(list.scrollLeft).toBe(240);
  });
});

describe('세션 목록에서 연 세션 메뉴', () => {
  const row = (name: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('.session-list .session-row')).find(
      (el) => el.querySelector('.session-row__name')?.textContent === name,
    ) as HTMLElement;
  const listOpen = () => useStore.getState().sessionList !== null;

  function openList() {
    setup();
    fireEvent.click(screen.getByLabelText('세션 목록'));
    expect(document.querySelector('.session-list')).toBeTruthy();
  }

  /** 행을 우클릭할 때 브라우저가 보내는 순서 — 누름이 먼저 오고 그다음 contextmenu. */
  function rightClick(el: HTMLElement) {
    fireEvent.mouseDown(el, { button: 2, clientX: 200, clientY: 80 });
    fireEvent.contextMenu(el, { clientX: 200, clientY: 80 });
  }

  it('행을 우클릭해도 목록은 닫히지 않는다 — 그 세션으로 가서 메뉴가 목록 위에 뜬다', async () => {
    openList();
    rightClick(row('api · 서버'));
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(SECOND_SESSION));
    expect(menu()?.querySelector('.menu__title')?.textContent).toBe('api · 서버');
    expect(listOpen()).toBe(true);
    expect(document.querySelector('.session-list')).toBeTruthy();
  });

  it('메뉴에서 항목을 고르면 목록도 같이 닫힌다', async () => {
    openList();
    rightClick(row('api · 서버'));
    await waitFor(() => expect(useStore.getState().snapshot?.activeId).toBe(SECOND_SESSION));

    // 메뉴 위를 누르는 동안에는 목록이 먼저 닫히지 않는다.
    const item = menuItem('세션 복제');
    fireEvent.mouseDown(item, { button: 0 });
    expect(listOpen()).toBe(true);

    fireEvent.click(item);
    expect(menu()).toBeNull();
    expect(listOpen()).toBe(false);
    await waitFor(() => expect(backend.lastArgs('session_duplicate')).toEqual({ sessionId: SECOND_SESSION }));
  });

  it('빈 곳을 눌러 메뉴를 닫으면 목록도 같이 닫힌다', () => {
    openList();
    rightClick(row(useStore.getState().snapshot!.sessions[0].name));
    expect(menu()).toBeTruthy();

    fireEvent.mouseDown(document.body, { button: 0 });
    expect(menu()).toBeNull();
    expect(listOpen()).toBe(false);
  });

  it('목록 안을 누르면 메뉴만 걷히고 목록은 남는다 — 다른 행을 우클릭하면 그 세션의 메뉴로', async () => {
    openList();
    const firstName = useStore.getState().snapshot!.sessions[0].name;
    rightClick(row(firstName));
    expect(menu()?.querySelector('.menu__title')?.textContent).toBe(firstName);

    fireEvent.mouseDown(screen.getByLabelText('세션 검색'), { button: 0 });
    expect(menu()).toBeNull();
    expect(listOpen()).toBe(true);

    rightClick(row(firstName));
    rightClick(row('api · 서버'));
    await waitFor(() => expect(menu()?.querySelector('.menu__title')?.textContent).toBe('api · 서버'));
    expect(listOpen()).toBe(true);
  });

  it('탭에서 연 메뉴는 예전처럼 목록을 닫는다', () => {
    openList();
    fireEvent.contextMenu(tab(FIRST), { clientX: 120, clientY: 20 });
    expect(menu()).toBeTruthy();
    expect(listOpen()).toBe(false);
  });
});
