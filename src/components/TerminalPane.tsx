import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Base64, ClipboardAddon, type ClipboardSelectionType } from '@xterm/addon-clipboard';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';

import {
  Channel,
  clearPtyScrollback,
  detachPty,
  openExternalUrl,
  openPty,
  readClipboardText,
  resizePty,
  writeClipboardText,
  writePty,
} from '../ipc/bridge';
import {
  MAX_PASTE_CHARS,
  describeSize,
  normalizeCopyText,
  sanitizePasteText,
} from '../lib/clipboard';
import { appOwnsKey, imeStrayControl, terminalKeyAction } from '../lib/keys';
import { createTermLinks } from '../lib/termLinks';
import { sanitizeTerminalText } from '../lib/termText';
import { TERM_THEME, WORD_SEPARATOR } from '../lib/termTheme';
import { registerTerminalClipboard, terminalClipboard } from '../lib/terminalRegistry';
import {
  WIN32_INPUT_MODE,
  inputSequence,
  newlineSequence,
  setWin32InputMode,
} from '../lib/win32Input';
import { useStore } from '../state/store';
import type { Pane, PtyExitEvent } from '../state/types';
import { TerminalScrollbar } from './TerminalScrollbar';

/**
 * OSC 52 의 시스템 클립보드 선택자.
 *
 * `ClipboardSelectionType` 은 ambient `const enum` 이라 `isolatedModules` 아래에서는 값으로
 * 가져올 수 없다. 타입만 빌려 오고 값은 리터럴로 쓴다.
 */
const SYSTEM_SELECTION = 'c' as ClipboardSelectionType;

/**
 * AI 를 대신 다시 띄웠다는 칩을 보여 주는 시간(ms). 첫 프롬프트를 기다렸다 명령을 치고(최대 5초,
 * `pty_open`), claude 가 뜨기까지 1~2초가 더 걸린다.
 */
const RESUME_CHIP_MS = 6000;

/** 벨을 화면으로 알리는 시간(ms). 소리는 내지 않는다 — 창이 여럿인 앱에서 어느 창인지 알 수 없다. */
const BELL_FLASH_MS = 140;

/**
 * "버퍼 지우기" 시퀀스 — 커서를 맨 위로, 화면을 지우고, 저장된 줄까지 버린다.
 *
 * 화면(xterm)과 Rust 코어에 **같은 값을 먹여** 두 버퍼가 갈라지지 않게 한다
 * (`commands/pty.rs` 의 `pty_clear` 도 이 시퀀스를 쓴다).
 */
const CLEAR_BUFFER_SEQ = '\x1b[H\x1b[2J\x1b[3J';

/**
 * 관리자 창이 셸 없이 멈춰 있는 까닭 — 그 위에 "관리자로 다시 열기 · 사용자 모드로 열기" 를 띄운다.
 *
 * - `held`: 앱을 다시 켜며(또는 복제한 세션에서) 관리자 셸을 저절로 띄우지 않았다.
 * - `cancelled`: UAC 확인을 취소했다.
 * - `failed`: 띄울 도구가 없거나 띄우다 실패했다.
 */
type Blocked = 'held' | 'cancelled' | 'failed';

const BLOCKED_TEXT: Record<Blocked, { title: string; hint: string }> = {
  held: {
    title: '관리자 터미널 · 아직 열지 않았습니다',
    hint: '앱을 다시 켜면 관리자 창은 저절로 열지 않습니다 — UAC 확인이 한꺼번에 뜨지 않게.',
  },
  cancelled: {
    title: '관리자 권한 확인이 취소되었습니다',
    hint: '다시 열면 UAC 확인이 한 번 더 뜹니다.',
  },
  failed: {
    title: '관리자 터미널을 열 수 없습니다',
    hint: '까닭은 위에 적혀 있습니다. 사용자 모드로 열 수 있습니다.',
  },
};

export function TerminalPane({ pane, sessionId }: { pane: Pane; sessionId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  /** 벨을 알릴 곳 — 창의 눈에 보이는 테두리는 `.term-body` 다. */
  const bodyRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // 스크롤 막대에 넘겨줄 인스턴스. ref 로는 막대가 붙을 때를 알 수 없어 상태로도 들고 있는다.
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const refresh = useStore((s) => s.refresh);
  const reopenTerminal = useStore((s) => s.reopenTerminal);

  // 터미널 수명은 패널 id 에 묶인다. 스냅샷이 갱신돼도 다시 만들지 않는다.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    const flash = (msg: string) => useStore.getState().flash(msg);

    // 하이퍼링크. `term` 이 아직 없으므로 칩을 붙일 곳은 나중에 읽는다 (마우스를 올릴 때 불린다).
    let live: Terminal | null = null;
    const links = createTermLinks({
      element: () => live?.element,
      flash,
      open: openExternalUrl,
    });

    const term = new Terminal({
      allowProposedApi: true,
      // Cascadia Mono → (없으면) 함께 담은 Noto Sans Mono → 한글은 Noto Sans KR.
      // 앞의 두 글꼴에는 한글 글리프가 **하나도 없어서** 마지막 항목이 반드시 있어야 한다.
      fontFamily: "'Cascadia Mono', 'Noto Sans Mono', 'Noto Sans KR', monospace",
      fontSize: pane.zoom,
      // 1.0 이 윈도우 터미널의 칸 비율에 가깝지만, 한글을 그리는 Noto Sans KR 의 글자 상자가
      // 1.45em 이라 칸 높이가 그보다 낮으면 위아래가 잘린다. 1.25 가 잘리지 않는 가장 좁은 값이다.
      lineHeight: 1.25,
      // 0 이 기본값이지만 명시해 둔다 — WebGL 렌더러는 칸 너비를 내림한 **뒤에** 이 값을 더해서,
      // 0 이 아니면 글자가 칸에서 조금씩 밀려난다.
      letterSpacing: 0,
      fontWeight: 400,
      // 이제 진짜 700 얼굴이 담겨 있다 (`app.css` 의 cascadia-mono/700).
      fontWeightBold: 700,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 8192,
      theme: TERM_THEME,
      wordSeparator: WORD_SEPARATOR,
      // 주지 않으면 xterm 이 자기 기본 동작으로 물러난다 — 영어 confirm 한 번 뒤 `window.open()`
      // 이고, 수정자도 요구하지 않으며, 우리 주소 검사를 지나지 않는다 (`lib/termLinks.ts`).
      linkHandler: links.handler,
      // 한글 등 넓은 글자의 칸 수를 정확히 세도록 unicode 11 표를 쓴다.
      windowsPty: { backend: 'conpty' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';

    // OSC 52 — ssh·tmux·vim 안에서 복사한 내용이 윈도우 클립보드까지 오게 한다.
    term.loadAddon(
      new ClipboardAddon(new Base64(), {
        // 원격이 내 클립보드를 **읽는** 것은 막는다. 유출 경로가 된다.
        readText: () => '',
        writeText: (selection, data) =>
          selection === SYSTEM_SELECTION ? writeClipboardText(data).catch(() => {}) : undefined,
      }),
    );

    // ConPTY 는 부팅하며 `CSI ? 9001 h` 로 win32-input-mode 를 청한다 (`lib/win32Input.ts`).
    // xterm 은 모르는 사설 모드라 조용히 버리므로 여기서 가로채 기억해 둔다.
    // **우리 것이 아니면 반드시 false 를 돌려준다** — 이 자리는 대체 화면·괄호 붙여넣기·마우스
    // 보고가 모두 지나가는 길목이라, true 를 잘못 돌려주면 xterm 의 기본 처리가 통째로 사라진다.
    const win32Mode = (on: boolean) => (params: (number | number[])[]) => {
      if (params.length !== 1 || params[0] !== WIN32_INPUT_MODE) return false;
      setWin32InputMode(pane.id, on);
      return true;
    };
    const modeHandlers = [
      term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, win32Mode(true)),
      term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, win32Mode(false)),
    ];

    live = term;
    term.open(host);
    try {
      const webgl = new WebglAddon();
      // 절전에서 깨거나 드라이버가 갱신되면 GPU 컨텍스트가 날아간다. 그대로 두면 셸은 계속
      // 도는데 화면만 옛 글자로 얼어붙는다. xterm 이 안내하는 처리는 애드온을 떼는 것뿐 —
      // 그러면 DOM 렌더러로 돌아가 다시 그려진다.
      webgl.onContextLoss(() => {
        webgl.dispose();
        flash('그래픽 컨텍스트를 잃어 기본 렌더러로 돌아갔습니다');
      });
      term.loadAddon(webgl);
    } catch {
      // WebGL 이 아예 없으면 기본 DOM 렌더러로 조용히 물러난다.
    }

    // 평범한 글자 속 주소도 윈도우 터미널처럼 누를 수 있게 한다 (OSC 8 은 xterm 이 이미 안다).
    // 찾는 규칙은 애드온 기본값을 그대로 쓴다 — http·https 만 잡고 문장 끝 구두점을 떼 준다
    // (`WebLinksAddon.ts` 의 `strictUrlRegex`). 우리가 다시 쓰면 localhost 같은 것을 놓친다.
    term.loadAddon(
      new WebLinksAddon(links.activate, { hover: links.hover, leave: links.leave }),
    );
    fit.fit();

    termRef.current = term;
    fitRef.current = fit;
    setTerminal(term);

    const copySelection = async () => {
      const text = normalizeCopyText(term.getSelection());
      if (!text) {
        flash('선택한 내용이 없습니다');
        return;
      }
      try {
        await writeClipboardText(text);
        // 선택을 지워야 다음 Ctrl+C 가 다시 실행 중인 명령을 끊는다.
        term.clearSelection();
        flash(`${text.length}자 복사됨`);
      } catch {
        flash('클립보드에 복사할 수 없습니다');
      }
    };

    // 클립보드 읽기는 비동기지만 붙여넣기끼리의 순서는 체인으로 지킨다.
    let pasteChain: Promise<void> = Promise.resolve();
    const pasteClipboard = () => {
      pasteChain = pasteChain.then(async () => {
        const raw = await readClipboardText();
        if (disposed || !raw) return;
        if (raw.length > MAX_PASTE_CHARS) {
          flash(`클립보드 내용이 너무 큽니다 (${describeSize(raw.length)}) — 붙여넣지 않았습니다`);
          return;
        }
        // 괄호 붙여넣기 모드는 xterm 이 알아서 감싼다 — 셸이 타이핑과 구분할 수 있게.
        term.paste(sanitizePasteText(raw));
      });
    };

    /**
     * 윈도우 터미널의 "버퍼 지우기"(Ctrl+Shift+K).
     *
     * 두 곳을 함께 비워야 한다 — 스크롤백의 진짜 주인은 Rust 코어이고, 화면만 비우면 세션을
     * 다녀올 때 `pty_open` 이 `serialize_scrollback` 을 다시 써 방금 버린 줄이 되살아난다.
     *
     * 그래서 **같은 시퀀스를 양쪽에 먹인다** — `CUP`(커서 맨 위) · `ED 2`(화면) · `ED 3`(저장된 줄).
     * xterm 의 `clear()` 는 프롬프트 줄 하나를 남기는데 코어는 남기지 않아서, 그것으로는 두 버퍼가
     * 어긋난 채 갈라진다. 같은 바이트를 주면 같은 상태가 된다 (xterm 도 ED 3 를 안다 —
     * `common/InputHandler.ts` 의 `eraseInDisplay` case 3).
     *
     * **대체 화면에서는 하지 않는다.** claude·codex·vim 이 도는 자리인데, 거기서는 (1) 지울
     * 스크롤백이 애초에 없고(대체 화면에는 히스토리가 없다), (2) `ED 2` 가 그 프로그램이 그려 둔
     * 화면만 지워 버린다 — 프로그램은 지워졌다는 것을 모르므로 다시 그리지도 않는다.
     */
    const clearScrollback = () => {
      if (term.buffer.active.type === 'alternate') {
        flash('전체화면 프로그램이 도는 동안에는 버퍼를 비울 수 없습니다');
        return;
      }
      term.write(CLEAR_BUFFER_SEQ);
      // 성공을 먼저 알리지 않는다 — Rust 쪽이 실패하면 되살아날 것이기 때문이다.
      void clearPtyScrollback(pane.id)
        .then(() => flash('스크롤백을 비웠습니다'))
        .catch(() => flash('스크롤백을 비우지 못했습니다'));
    };

    const unregisterClipboard = registerTerminalClipboard(pane.id, {
      copy: copySelection,
      paste: pasteClipboard,
    });

    /**
     * 줄바꿈 — 한글을 치던 중이면 그 글자 뒤로 미룬다.
     *
     * 조합 중인 음절은 xterm 이 **조합이 끝난 다음 틱에** 내보낸다. `compositionend` 자리에서
     * 곧바로 보내지 않고 `setTimeout(…, 0)` 으로 미루는데(`CompositionHelper` 의
     * `_finalizeComposition`), 브라우저가 `compositionend` **뒤에** 밀어 넣는 `input` 이벤트까지
     * 봐야 진짜로 확정된 글자를 알 수 있기 때문이다.
     *
     * 그래서 `Shift+Enter` 를 누른 그 자리에서 줄바꿈을 곧바로 써 버리면 아직 나가지 않은 그
     * 음절을 앞질러 버린다 — `claude`·`codex` 에서 **마지막 글자가 다음 줄 머리로 밀리던** 자리다.
     * 조합이 끝나기를 기다렸다가 보내면 순서가 지켜진다. 이 처리기는 xterm 것보다 나중에 붙으므로
     * (터미널을 연 뒤에 붙인다) 여기서 잡는 `setTimeout(…, 0)` 도 xterm 이 먼저 잡아 둔 것 뒤에
     * 놓인다 — 음절이 먼저, 줄바꿈이 뒤.
     *
     * 미룰 자리를 알아내는 데 키 이벤트의 `isComposing` 만으로는 모자란다. 크로미움은 IME 가
     * 음절을 확정하며 넘긴 `Enter` 를 `compositionend` **뒤에** 주기도 하는데, 그때도 글자는
     * 아직 위의 `setTimeout` 안에 남아 있다. 그래서 조합의 시작과 끝을 우리가 직접 따라간다.
     */
    const textarea = term.textarea;
    /** 지금 조합 중인가 (`compositionstart` ~ `compositionend`). */
    let composing = false;
    /** 조합이 끝나 xterm 이 그 글자를 내보내기를 기다리는 중. */
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    /** 그 사이에 눌려 글자 뒤로 미룬 입력(줄바꿈 · IME 가 버릴 뻔한 제어 키), 누른 순서대로. */
    let held: Array<() => void> = [];

    const sendNewline = () => {
      // 스크롤을 올려 둔 채 넣은 줄이 화면 밖에 남지 않게 한다 — 키를 가로챈 탓에
      // xterm 이 원래 하는 자동 스크롤이 건너뛰어진다.
      term.scrollToBottom();
      // ConPTY 가 win32-input-mode 를 청했으면 진짜 키 이벤트로, 아니면 예전처럼 순수 LF 로.
      // 어느 쪽이든 바이트로 펴지는 곳에는 LF 가 닿는다 (`lib/win32Input.ts`).
      void writePty(pane.id, newlineSequence(pane.id)).catch(() => {});
    };

    const releaseHeld = () => {
      flushTimer = undefined;
      const pending = held;
      held = [];
      for (const send of pending) send();
    };

    /** 조합 중이거나, 조합이 방금 끝나 글자가 아직 나가지 않았으면 그 뒤로 미룬다. */
    const afterComposition = (send: () => void) => {
      if (composing || flushTimer !== undefined) {
        held.push(send);
        return;
      }
      send();
    };

    const pressNewline = () => afterComposition(sendNewline);

    const onCompositionStart = () => {
      composing = true;
    };
    const onCompositionEnd = () => {
      composing = false;
      clearTimeout(flushTimer);
      flushTimer = setTimeout(releaseHeld, 0);
    };
    textarea?.addEventListener('compositionstart', onCompositionStart);
    textarea?.addEventListener('compositionend', onCompositionEnd);

    term.attachCustomKeyEventHandler((e) => {
      const action = terminalKeyAction(e);
      // 선택이 없으면 Ctrl+C 는 예전처럼 셸로 가 실행 중인 명령을 끊는다.
      const passThrough = action === 'copy-if-selection' && term.getSelection().trim() === '';

      // 한글 입력 상태에서 IME 가 229 표시만 붙여 넘긴 Ctrl+C·Esc. 그대로 두면 xterm 이 IME 의 것으로
      // 보고 버린다(`lib/keys.ts` 의 `imeStrayControl`). 조합 중이 아니면 IME 가 할 일이 없으니 같은
      // 바이트를 타이핑과 같은 길로 대신 보낸다 — 조합이 막 끝났으면 그 글자 뒤에.
      // 조합 중에는 가로채지 않는다. 언제 끝날지 모르는데 붙잡아 두면 한참 뒤에 ^C 가 튀어나간다.
      if (!composing && (action === null || passThrough)) {
        const stray = imeStrayControl(e);
        if (stray) {
          e.preventDefault();
          e.stopPropagation();
          afterComposition(() => term.input(stray));
          return false;
        }
      }

      // 한글 조합 중에는 클립보드·줄바꿈 말고 아무것도 가로채지 않는다. 조합 중인 음절은 아직
      // PTY 로 가지 않았을 수 있어, 다른 키를 앞질러 보내면 입력 순서가 뒤집힌다. 복사·붙여넣기는
      // 조합에 섞이는 조합이 아니고, 클립보드 읽기가 비동기라 사실상 조합이 먼저 끝난다.
      // 줄바꿈은 조합이 끝난 뒤로 미뤄 보내므로(`pressNewline`) 역시 순서를 어기지 않는다.
      const safeWhileComposing =
        action === 'copy' ||
        action === 'paste' ||
        action === 'copy-if-selection' ||
        action === 'newline';
      if (!safeWhileComposing && (e.isComposing || e.keyCode === 229)) return true;

      if (action) {
        // (Ctrl+V 는 대체 화면에서도 붙여넣기다 — claude·codex 가 거기서 돌기 때문이다.
        //  vim 의 비주얼 블록은 vim 이 안내하는 대로 Ctrl+Q 를 쓴다.)
        if (!passThrough) {
          // xterm 의 ^C/^V 전송과 웹뷰 기본 붙여넣기(중복!)를 함께 막는다.
          e.preventDefault();
          e.stopPropagation();
          if (action === 'paste') {
            // xterm 은 이 처리기가 false 를 돌려주면 자기 scrollOnUserInput 을 건너뛴다 —
            // 스크롤을 올려 둔 채 claude·codex 에 붙여넣으면 방금 넣은 게 화면 밖에 남는다.
            term.scrollToBottom();
            pasteClipboard();
          } else if (action === 'select-all') {
            term.selectAll();
          } else if (action === 'clear') {
            clearScrollback();
          } else if (action === 'newline') {
            pressNewline();
          } else {
            void copySelection();
          }
          return false;
        }
      }
      return !appOwnsKey(e);
    });

    // 키 입력 → PTY. (ConPTY 의 커서 위치 질의도 xterm 이 여기로 답한다.)
    // ConPTY 파서를 열어 둔 채 끝나는 입력(Esc 등)만 win32 레코드로 바꾼다 (`lib/win32Input.ts`).
    const dataSub = term.onData((d) => void writePty(pane.id, inputSequence(pane.id, d)).catch(() => {}));
    const binarySub = term.onBinary((d) => void writePty(pane.id, d).catch(() => {}));

    // 셸이 OSC 0/2 로 알려 주는 제목을 창 머리글에 그대로 싣는다 — 지금 무엇이 도는지가 보인다.
    // 값은 프로그램이 정하므로 반드시 다듬어 넣는다 (`lib/termText.ts`).
    const titleSub = term.onTitleChange((raw) => {
      if (disposed) return;
      const clean = sanitizeTerminalText(raw);
      if (clean) useStore.getState().setLiveTitle(pane.id, clean);
    });

    // 벨. xterm 5.5 에는 벨 표시가 아예 없어 지금까지 완전히 조용했다 (탭 완성 모호, 검색 실패…).
    let bellTimer: ReturnType<typeof setTimeout> | undefined;
    const bellSub = term.onBell(() => {
      const body = bodyRef.current;
      if (disposed || !body) return;
      body.classList.add('term-body--bell');
      clearTimeout(bellTimer);
      // 벨이 연달아 오면 깜빡이지 않고 켜진 상태를 늘린다.
      bellTimer = setTimeout(() => body.classList.remove('term-body--bell'), BELL_FLASH_MS);
    });

    // PTY → 화면. rAF 로 모아 써서 대량 출력에도 프레임을 지킨다.
    const queue: Uint8Array[] = [];
    let frame = 0;
    let restoreDone = false;

    const flushQueue = () => {
      frame = 0;
      if (disposed || !restoreDone) return;
      while (queue.length) {
        term.write(queue.shift()!);
      }
    };
    const schedule = () => {
      if (frame || disposed) return;
      frame = requestAnimationFrame(flushQueue);
    };

    /**
     * xterm 의 스크롤 영역을 버퍼에 다시 맞춘다 — **보던 자리는 그대로 둔 채.**
     *
     * xterm 의 휠은 `.xterm-viewport` 의 DOM `scrollTop` 을 움직이고, 그 스크롤 영역의 높이는
     * `Viewport.syncScrollArea()` 가 맞춘다(xterm 5.5 `browser/Viewport.ts`). 그런데 그 동기화는 버퍼가
     * **스크롤될 때**(onScroll)와 치수가 바뀔 때만 불린다. 복원은 수천 줄을 부팅 직후 — 레이아웃과
     * 글꼴이 자리 잡기 전 — 에 한꺼번에 쓰고, 그 뒤 셸 프롬프트는 화면 안에서만 그려져 onScroll 이
     * 다시 오지 않는다. 그러면 낡은 높이가 남아 **휠이 먹지 않는다.** PageUp/PageDown 을 누르면
     * 살아나던 것은 그 키가 셸로 가 ConPTY 가 화면을 다시 그리고, 그 출력이 우연히 동기화를 일으켰기
     * 때문이다. 같은 일을 여기서 일부러 한다.
     *
     * 한 줄 올렸다 내리는(맨 위면 내렸다 올리는) 왕복이라 `ydisp` 와 "사용자가 올려 둔" 상태는 제자리로
     * 돌아오고 onScroll 만 두 번 난다. 그래서 위로 올려 읽던 중에 불려도 바닥으로 끌려가지 않는다.
     */
    let resyncFrame = 0;
    const resyncViewport = () => {
      if (disposed || resyncFrame) return;
      resyncFrame = requestAnimationFrame(() => {
        resyncFrame = 0;
        if (disposed) return;
        if (host.clientWidth > 0 && host.clientHeight > 0) {
          try {
            fit.fit();
          } catch {
            // 치수를 못 재는 순간이면 다음 계기(ResizeObserver)가 맞춘다.
          }
        }
        const buf = term.buffer.active;
        if (buf.type !== 'normal' || buf.baseY <= 0) return;
        const dir = buf.viewportY > 0 ? -1 : 1;
        term.scrollLines(dir);
        term.scrollLines(-dir);
      });
    };

    // 글꼴(Cascadia Mono·Noto)은 처음 쓰일 때 내려받는다 — 다 오면 칸 치수가 달라질 수 있다.
    void document.fonts?.ready?.then(resyncViewport);
    // 창이 가려졌다 돌아오면(최소화·잠금 해제) 그사이 쌓인 출력으로 영역이 낡았을 수 있다.
    const onVisibility = () => {
      if (document.visibilityState === 'visible') resyncViewport();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const channel = new Channel<ArrayBuffer>();
    channel.onmessage = (buf) => {
      queue.push(new Uint8Array(buf));
      schedule();
    };

    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    // 사용자가 방금 관리자로 연 창만 관리자 셸을 띄운다 — 다시 켤 때는 Rust 가 `held` 로 기다린다.
    const elevate = !!useStore.getState().elevateOnce[pane.id];
    const elevated = !!pane.launch?.elevated;
    void openPty(sessionId, pane.id, term.cols, term.rows, channel, elevate)
      .then((res) => {
        // 한 번 띄웠으면 표시를 지운다 — 다음에 화면을 다시 붙일 때 UAC 를 다시 띄우지 않게.
        if (elevate) useStore.getState().clearElevateOnce(pane.id);
        if (disposed) return;
        if (res.held) {
          // 지난 화면만 보여 주고 셸은 띄우지 않았다 — 덮개가 버튼으로 묻는다.
          const replay = res.restored + res.banner;
          if (replay) term.write(replay, resyncViewport);
          restoreDone = true;
          setBlocked('held');
          return;
        }
        if (res.resumed) {
          useStore.getState().setResuming(pane.id, res.resumed);
          resumeTimer = setTimeout(() => useStore.getState().setResuming(pane.id, null), RESUME_CHIP_MS);
        }
        // 새로 띄운 셸이면 앞선 셸의 제목을 물려받지 않는다 (다시 붙은 것이면 그대로 둔다 —
        // 재생되는 스크롤백에는 OSC 가 없어서 그 제목이 유일하게 남은 정보다).
        if (!res.attached) useStore.getState().clearLiveTitle(pane.id);
        // 이전 화면을 먼저 되살리고, 배너로 과거와 현재를 가른다. 다 읽힌 뒤에(콜백) 스크롤 영역을
        // 다시 맞춘다 — 그러지 않으면 복원 직후 휠이 먹지 않는다(`resyncViewport`).
        const replay = res.restored + res.banner;
        if (replay) term.write(replay, resyncViewport);
        restoreDone = true;
        schedule();
        void refresh();
      })
      .catch((e: unknown) => {
        if (elevate) useStore.getState().clearElevateOnce(pane.id);
        if (disposed) return;
        const msg = typeof e === 'string' ? e : '셸을 시작할 수 없습니다';
        term.write(`\r\n\x1b[31m${msg}\x1b[0m\r\n`);
        restoreDone = true;
        if (elevated) setBlocked('failed');
      });

    // 패널 크기가 바뀌면 ConPTY 에도 알려야 프롬프트 폭이 따라온다.
    let resizeFrame = 0;
    /** 크기가 0 이던(가려진) 동안에는 xterm 이 스크롤 영역을 바르게 잴 수 없다. */
    let wasHidden = false;
    const observer = new ResizeObserver(() => {
      if (resizeFrame) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;
        if (disposed) return;
        if (host.clientWidth === 0 || host.clientHeight === 0) {
          wasHidden = true;
          return;
        }
        try {
          fit.fit();
        } catch {
          return;
        }
        void resizePty(pane.id, term.cols, term.rows).catch(() => {});
        if (wasHidden) {
          wasHidden = false;
          resyncViewport();
        }
      });
    });
    observer.observe(host);

    // 셸이 끝나면 화면에 남겨 알린다 (창은 그대로 두어 스크롤백을 읽을 수 있게).
    const exitPromise = listen<PtyExitEvent>('pty://exit', (event) => {
      if (disposed || event.payload.paneId !== pane.id) return;
      if (event.payload.reason === 'elevationCancelled') {
        term.write('\r\n\x1b[33m[관리자 권한 확인이 취소되었습니다]\x1b[0m\r\n');
        setBlocked('cancelled');
      } else {
        term.write(`\r\n\x1b[90m[프로세스 종료 · 코드 ${event.payload.code}]\x1b[0m\r\n`);
      }
      // 셸이 없어졌으면 그 셸이 알려 준 제목도 더 이상 참이 아니다.
      useStore.getState().clearLiveTitle(pane.id);
      void refresh();
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(resizeFrame);
      cancelAnimationFrame(resyncFrame);
      document.removeEventListener('visibilitychange', onVisibility);
      observer.disconnect();
      dataSub.dispose();
      binarySub.dispose();
      titleSub.dispose();
      bellSub.dispose();
      clearTimeout(bellTimer);
      clearTimeout(resumeTimer);
      useStore.getState().setResuming(pane.id, null);
      bodyRef.current?.classList.remove('term-body--bell');
      clearTimeout(flushTimer);
      textarea?.removeEventListener('compositionstart', onCompositionStart);
      textarea?.removeEventListener('compositionend', onCompositionEnd);
      links.dispose();
      modeHandlers.forEach((h) => h.dispose());
      unregisterClipboard();
      void exitPromise.then((un) => un());
      // 세션을 옮기는 것뿐일 수 있으므로 셸은 죽이지 않고 채널만 뗀다.
      void detachPty(pane.id).catch(() => {});
      term.dispose();
      live = null;
      termRef.current = null;
      fitRef.current = null;
      setTerminal(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.id, sessionId]);

  // 확대 배율은 별도로 따라간다 — 터미널을 다시 만들지 않는다.
  useEffect(() => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    if (term.options.fontSize === pane.zoom) return;
    term.options.fontSize = pane.zoom;
    try {
      fit.fit();
    } catch {
      return;
    }
    void resizePty(pane.id, term.cols, term.rows).catch(() => {});
  }, [pane.zoom, pane.id]);

  return (
    <div
      className="term-body"
      ref={bodyRef}
      onMouseDown={(e) => {
        // 편집 모드의 드래그를 방해하지 않도록 선택 조작만 흘려보낸다.
        if (useStore.getState().editMode) {
          e.preventDefault();
          return;
        }
        // 가운데 버튼 = 붙여넣기. 마우스를 쓰는 앱(vim·tmux)이 이미 가져갔으면 넘긴다.
        if (e.button === 1 && !e.defaultPrevented) {
          e.preventDefault();
          termRef.current?.scrollToBottom();
          terminalClipboard(pane.id)?.paste();
        }
      }}
    >
      {/*
        xterm 이 자기 DOM 을 붙일 노드에는 리액트 자식을 두지 않는다 — 한 노드를 둘이 만지면
        서로의 자식을 지운다. 그래서 호스트를 안쪽으로 한 겹 내리고 막대는 형제로 둔다.
        (FitAddon 은 `.xterm` 의 부모를 재므로 이제 `.term-host` 를 본다.)
      */}
      <div className="term-host" ref={hostRef} />
      {terminal && <TerminalScrollbar term={terminal} ai={pane.ai} />}
      {blocked && (
        <div className="term-held" role="group" aria-label="관리자 터미널 다시 열기">
          <div className="term-held__title">🛡 {BLOCKED_TEXT[blocked].title}</div>
          <div className="term-held__hint">{BLOCKED_TEXT[blocked].hint}</div>
          <div className="term-held__actions">
            <button
              className="primary-btn"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => void reopenTerminal(pane.id, true)}
            >
              🛡 관리자로 다시 열기
            </button>
            <button
              className="ghost-btn term-held__user"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => void reopenTerminal(pane.id, false)}
            >
              사용자 모드로 열기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
