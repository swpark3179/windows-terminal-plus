import { useEffect } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';

import { CommandPalette } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ContextMenu } from './components/ContextMenu';
import { TerminalMenu } from './components/TerminalPicker';
import { EditToolbar } from './components/EditToolbar';
import { FilePicker } from './components/FilePicker';
import { NewFileDialog } from './components/NewFileDialog';
import { NewSessionDialog } from './components/NewSessionDialog';
import { PaneGrid } from './components/PaneGrid';
import { SessionList } from './components/SessionList';
import { SessionTabs } from './components/SessionTabs';
import { SettingsModal } from './components/SettingsModal';
import { ShortcutHelp } from './components/ShortcutHelp';
import { StatusBar } from './components/StatusBar';
import { TitleBar } from './components/TitleBar';
import { Toast } from './components/Toast';
import { flushSnapshot } from './ipc/bridge';
import { createDropHint, pointInBox } from './lib/fileDrop';
import { appOwnsKey, arrowDir, terminalFocused } from './lib/keys';
import { activePanes, activeSession, dirtyPanes, useStore } from './state/store';

/** 입력을 받는 모달이 떠 있는가 — 그동안은 세션·창을 옮기는 키를 듣지 않는다. */
function modalOpen(s: ReturnType<typeof useStore.getState>): boolean {
  return !!(s.palette || s.settings || s.newSession || s.confirm || s.picker || s.newFile || s.help);
}

/** 글을 치는 칸(팔레트·설정·이름 고치기 등). 터미널의 입력칸(textarea)은 여기에 들지 않는다. */
function typingTarget(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLSelectElement;
}

/** 크래시로 스냅샷을 통째로 잃지 않도록 주기적으로 한 번 기록한다. */
const FLUSH_INTERVAL_MS = 120_000;

export function App() {
  const ready = useStore((s) => s.ready);
  const editMode = useStore((s) => s.editMode);
  const boot = useStore((s) => s.boot);

  useEffect(() => {
    void boot();
  }, [boot]);

  // ── 전역 단축키 ────────────────────────────────────
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const store = useStore.getState();
      const k = e.key.toLowerCase();

      if (e.ctrlKey && e.shiftKey && k === 'p') {
        e.preventDefault();
        store.openPalette();
        return;
      }
      if (store.palette) return;

      // 전체화면은 터미널 안에서도 되돌릴 수 있어야 한다 (Esc 는 셸·vim 의 것이라 쓰지 않는다).
      if (e.ctrlKey && e.shiftKey && k === 'f') {
        e.preventDefault();
        void store.toggleFull();
        return;
      }

      // 세션 전환 — 윈도우 터미널의 다음/이전 탭(Ctrl+Tab · Ctrl+Shift+Tab)과 같은 자리.
      // 브라우저의 Tab 포커스 이동도 함께 막는다.
      if (e.ctrlKey && !e.altKey && k === 'tab') {
        e.preventDefault();
        if (!modalOpen(store)) store.cycleSession(e.shiftKey ? -1 : 1);
        return;
      }

      // 옆 창으로 — 윈도우 터미널의 moveFocus(Alt+방향키). AltGr(Ctrl+Alt)·Shift 는 넘긴다.
      // 웹뷰의 Alt+← (뒤로 가기)도 함께 막는다.
      if (e.altKey && !e.ctrlKey && !e.shiftKey) {
        const dir = arrowDir(e);
        if (dir && !typingTarget(e.target)) {
          e.preventDefault();
          if (!modalOpen(store) && !store.sessionList) store.focusNeighbor(dir);
          return;
        }
      }

      // 새 세션 — 윈도우 터미널의 "새 탭"(Ctrl+Shift+T)과 같은 자리.
      // 탭이 어디에 있든 터미널이 포커스를 쥐고 있든 늘 열려 있어야 하는 길이다.
      // 이름을 묻는 창이 먼저 뜨고, 이름을 받아야 세션이 만들어진다.
      if (e.ctrlKey && e.shiftKey && k === 't') {
        e.preventDefault();
        store.openNewSession();
        return;
      }

      if (k === 'escape') {
        store.closeOverlays();
        return;
      }

      // 터미널이 포커스를 갖고 있으면 앱이 쓰겠다고 선언한 조합만 가져온다.
      if (terminalFocused() && !appOwnsKey(e)) return;
      if (!e.ctrlKey) return;

      const sel = store.sel;
      if (k === 'b') {
        e.preventDefault();
        store.toggleTabs();
      } else if (k === 'e') {
        e.preventDefault();
        store.toggleEdit();
      } else if (k === ',') {
        e.preventDefault();
        store.openSettings();
      } else if (k === 's') {
        e.preventDefault();
        // 저장할 수 있는 창에만 보낸다. 고른 창은 터미널일 수 있고(새 세션은 늘 그렇다),
        // 그때 그냥 보내면 백엔드가 "저장할 경로가 없습니다" 를 돌려줘 토스트만 뜬다.
        const pane = activePanes(store.snapshot).find((p) => p.id === sel);
        if (pane?.path) void store.savePane(pane.id);
      } else if (k === '=' || k === '+') {
        e.preventDefault();
        if (sel) void store.zoomBy(sel, 1);
      } else if (k === '-') {
        e.preventDefault();
        if (sel) void store.zoomBy(sel, -1);
      } else if (k === '0') {
        e.preventDefault();
        if (sel) void store.zoomReset(sel);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // ── Ctrl + 휠로 창별 확대 ──────────────────────────
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      // 이미지 창은 글자 크기가 아니라 그림 배율을 스스로 조절한다.
      if (target.closest('.image-pane')) return;
      const host = target.closest('[data-pane]');
      if (!host) return;
      e.preventDefault();
      const paneId = host.getAttribute('data-pane');
      if (paneId) void useStore.getState().zoomBy(paneId, e.deltaY < 0 ? 1 : -1);
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, []);

  // ── 병합 드래그는 어디서 놓든 마무리된다 ───────────
  useEffect(() => {
    const onUp = () => {
      if (useStore.getState().dragMerge) void useStore.getState().finishMerge();
    };
    window.addEventListener('mouseup', onUp);
    return () => window.removeEventListener('mouseup', onUp);
  }, []);

  // ── OS 에서 끌어온 파일 ────────────────────────────
  //
  // Tauri 웹뷰는 HTML5 파일 드롭을 막아 두므로 네이티브 이벤트로 실제 경로를 받는다.
  // 안내("여기에 놓아 파일 열기")는 커서가 창 격자 위에 있는 동안만 — 격자 밖으로 나가거나,
  // `Esc` 로 그만두거나, OS 의 `over` 가 끊기면 걷는다(`lib/fileDrop.ts`).
  useEffect(() => {
    const hint = createDropHint((on) => useStore.getState().setFileDrop(on));
    // 네이티브 좌표는 물리 픽셀이다 → CSS 픽셀.
    const css = (p: { x: number; y: number }) => {
      const ratio = window.devicePixelRatio || 1;
      return { x: p.x / ratio, y: p.y / ratio };
    };
    const overStage = (p: { x: number; y: number }) => {
      const { x, y } = css(p);
      return pointInBox(document.querySelector('.stage')?.getBoundingClientRect(), x, y);
    };

    const pending = getCurrentWebview().onDragDropEvent((event) => {
      const store = useStore.getState();
      const payload = event.payload;

      if (payload.type === 'enter' || payload.type === 'over') {
        hint.over(overStage(payload.position));
        return;
      }
      if (payload.type === 'leave') {
        hint.end();
        return;
      }
      if (payload.type !== 'drop') return;

      hint.end();
      const path = payload.paths[0];
      if (!path) return;

      const session = activeSession(store.snapshot);
      if (!session) return;

      // 놓은 지점 아래의 창을 찾는다.
      const at = css(payload.position);
      const el = document.elementFromPoint(at.x, at.y);
      const hostId = el instanceof Element ? el.closest('[data-pane]')?.getAttribute('data-pane') : null;
      const under = session.panes.find((p) => p.id === hostId);

      const target =
        under && under.kind === 'empty' ? under : session.panes.find((p) => p.kind === 'empty');

      if (!target) {
        store.flash('빈 블럭이 없습니다 — Ctrl+E 로 창을 분할한 뒤 놓아주세요');
        return;
      }
      void store.openFile(target.id, path);
    });

    // 끄는 동안 웹뷰가 키를 받고 있으면 `Esc` 로도 걷는다. 터미널에 가는 `Esc` 는 막지 않는다.
    // (보통은 끌기를 시작한 쪽이 키를 쥐고 있고, 그쪽이 끌기를 그만두면 OS 가 `leave` 를 보낸다.)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hint.end();
    };
    window.addEventListener('keydown', onKey, true);

    return () => {
      window.removeEventListener('keydown', onKey, true);
      hint.dispose();
      void pending.then((un) => un());
    };
  }, []);

  // ── 저장하지 않은 편집이 있으면 창을 못 닫게 잡는다 ──
  useEffect(() => {
    const win = getCurrentWindow();
    const pending = win.onCloseRequested((event) => {
      const store = useStore.getState();
      const dirty = dirtyPanes(store.snapshot);
      if (dirty.length === 0) return; // 그대로 닫히게 둔다

      // 기본 닫기를 막고 물어본다. 진행하기로 하면 destroy 로 강제 종료한다.
      event.preventDefault();
      const names = dirty.map((d) => d.pane.title).join(' · ');
      store.setConfirm({
        title: '저장하지 않은 변경이 있습니다',
        message:
          dirty.length === 1
            ? `${names} 의 변경 내용을 저장하고 종료할까요?`
            : `${dirty.length}개 파일의 변경 내용을 저장하고 종료할까요?`,
        detail: dirty.length > 1 ? names : (dirty[0].pane.path ?? undefined),
        saveLabel: '저장 후 종료',
        discardLabel: '저장하지 않고 종료',
        onSave: async () => {
          await store.saveAllDirty();
          await win.destroy();
        },
        onDiscard: async () => {
          await win.destroy();
        },
      });
    });

    return () => {
      void pending.then((un) => un());
    };
  }, []);

  // ── 주기적 스냅샷 ─────────────────────────────────
  //
  // flush 는 저장만 하는 게 아니라 창마다 돌고 있는 AI(`pane.ai`)를 다시 훑는 유일한 자리이기도
  // 하다(`state.rs` 의 `capture_ai`). 저장만 하고 끝내면 그 결과가 화면까지 오지 않아
  // 탭의 AI 표시도, 스크롤 막대의 claude·codex 처리도 다음 조작 때까지 미뤄진다.
  useEffect(() => {
    const timer = setInterval(() => {
      void flushSnapshot()
        .then(() => useStore.getState().refresh())
        .catch(() => {});
    }, FLUSH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  if (!ready) {
    return <div className="booting">Terminal++ · 스냅샷 여는 중…</div>;
  }

  return (
    <div className="app">
      <TitleBar />
      <SessionTabs placement="row" />
      <div className="main">
        {editMode && <EditToolbar />}
        <PaneGrid />
        <StatusBar />
      </div>

      <SessionList />
      <ShortcutHelp />
      <ContextMenu />
      <TerminalMenu />
      <CommandPalette />
      <FilePicker />
      <NewFileDialog />
      <NewSessionDialog />
      <SettingsModal />
      <ConfirmDialog />
      <Toast />
    </div>
  );
}
