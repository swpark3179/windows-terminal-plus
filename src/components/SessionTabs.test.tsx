/**
 * 세션 탭 줄 — 전환 · 이름 바꾸기 · 닫기(확인) · 끌어 순서 바꾸기 · 숨기기.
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
import { SessionTabs } from './SessionTabs';
import { useStore } from '../state/store';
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
  });
  render(
    <>
      <SessionTabs />
      <ConfirmDialog />
    </>,
  );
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

  it('터미널이 돌고 있는 세션은 닫기 전에 묻는다 — 가운데 클릭도 같다', async () => {
    setup();
    fireEvent(tab(SECOND_SESSION), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(screen.getByText('세션을 삭제할까요?')).toBeInTheDocument();
    expect(backend.calls).not.toContain('session_delete');

    fireEvent.click(screen.getByText('취소'));
    expect(backend.calls).not.toContain('session_delete');

    fireEvent.click(within(SECOND_SESSION).closeButton());
    fireEvent.click(screen.getByText('세션 삭제'));
    await waitFor(() => expect(backend.lastArgs('session_delete')).toEqual({ sessionId: SECOND_SESSION }));
    await waitFor(() => expect(tab(SECOND_SESSION)).toBeNull());
  });

  it('돌고 있는 것이 없으면 묻지 않고 닫는다', async () => {
    const snap = withTwoSessions();
    snap.sessions[1].panes[0].alive = false;
    setup(snap);
    fireEvent.click(within(SECOND_SESSION).closeButton());
    await waitFor(() => expect(backend.lastArgs('session_delete')).toEqual({ sessionId: SECOND_SESSION }));
  });

  it('저장하지 않은 파일이 있으면 저장 · 버리기 · 취소를 묻는다', () => {
    const snap = withTwoSessions();
    snap.sessions[0].panes = makeDirtySnapshot().sessions[0].panes;
    setup(snap);
    fireEvent.click(within(FIRST).closeButton());
    expect(screen.getByText('저장 후 삭제')).toBeInTheDocument();
    expect(screen.getByText('저장하지 않고 삭제')).toBeInTheDocument();
  });

  it('세션이 하나뿐이면 닫기 버튼이 없다', () => {
    setup(makeSnapshot());
    expect(tab(FIRST).querySelector('.tab__close')).toBeNull();
    act(() => useStore.getState().requestDeleteSession(FIRST));
    expect(useStore.getState().toast).toBe('마지막 세션은 삭제할 수 없습니다');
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

  it('⌃ 로 숨긴다', () => {
    setup();
    fireEvent.click(screen.getByLabelText('탭 줄 숨기기'));
    expect(document.querySelector('.tabs')).toBeNull();
    expect(backend.lastArgs('set_tabs_open')).toEqual({ open: false });
  });

  it('⌄ 는 세션 목록을 연다', () => {
    setup();
    fireEvent.click(screen.getByLabelText('세션 목록'));
    expect(useStore.getState().sessionList).not.toBeNull();
  });
});

function within(id: string) {
  return {
    closeButton: () => tab(id).querySelector('.tab__close') as HTMLButtonElement,
  };
}
