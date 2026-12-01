import { describe, expect, it } from 'vitest';

import { appOwnsKey, imeStrayControl, terminalKeyAction, type ImeKeyLike, type KeyLike } from './keys';

function key(over: Partial<KeyLike>): KeyLike {
  return { type: 'keydown', key: 'a', ctrlKey: false, shiftKey: false, altKey: false, ...over };
}

describe('terminalKeyAction', () => {
  it('Ctrl+Shift+C 와 Ctrl+Insert 는 복사다', () => {
    expect(terminalKeyAction(key({ key: 'C', ctrlKey: true, shiftKey: true }))).toBe('copy');
    expect(terminalKeyAction(key({ key: 'Insert', ctrlKey: true }))).toBe('copy');
  });

  it('Ctrl+Shift+V 와 Shift+Insert 는 붙여넣기다', () => {
    expect(terminalKeyAction(key({ key: 'V', ctrlKey: true, shiftKey: true }))).toBe('paste');
    expect(terminalKeyAction(key({ key: 'Insert', shiftKey: true }))).toBe('paste');
  });

  it('Ctrl+C 는 선택 여부에 맡기고 Ctrl+V 는 바로 붙여넣는다', () => {
    expect(terminalKeyAction(key({ key: 'c', ctrlKey: true }))).toBe('copy-if-selection');
    expect(terminalKeyAction(key({ key: 'v', ctrlKey: true }))).toBe('paste');
  });

  it('keydown 이 아니면 아무것도 하지 않는다 — 한 번 눌러 두 번 붙는 것을 막는다', () => {
    expect(terminalKeyAction(key({ type: 'keyup', key: 'v', ctrlKey: true }))).toBeNull();
    expect(terminalKeyAction(key({ type: 'keypress', key: 'c', ctrlKey: true }))).toBeNull();
  });

  it('AltGr(Ctrl+Alt) 는 넘긴다 — 그 자판의 문자 입력을 뺏으면 안 된다', () => {
    expect(terminalKeyAction(key({ key: 'v', ctrlKey: true, altKey: true }))).toBeNull();
    expect(terminalKeyAction(key({ key: 'c', ctrlKey: true, shiftKey: true, altKey: true }))).toBeNull();
  });

  it('Shift+Enter 와 Ctrl+Enter 는 줄바꿈이다', () => {
    expect(terminalKeyAction(key({ key: 'Enter', shiftKey: true }))).toBe('newline');
    expect(terminalKeyAction(key({ key: 'Enter', ctrlKey: true }))).toBe('newline');
    expect(terminalKeyAction(key({ key: 'Enter', ctrlKey: true, shiftKey: true }))).toBe('newline');
  });

  it('Alt 가 섞인 Enter 는 건드리지 않는다 — AltGr 방어와 같은 이유', () => {
    expect(terminalKeyAction(key({ key: 'Enter', shiftKey: true, altKey: true }))).toBeNull();
  });

  it('그냥 Enter 는 셸의 것이다', () => {
    expect(terminalKeyAction(key({ key: 'Enter' }))).toBeNull();
  });

  it('한글 입력 중이라 글자가 없으면 물리 키로 읽는다 — Ctrl+V 만 새어 나가던 증상', () => {
    // 크로미움은 한글 조합 상태에서 글자 대신 'Process'(keyCode 229)를 준다. 그러면 'v' 판정이
    // 통째로 빗나가, Shift+Insert 는 되는데 Ctrl+V 만 안 되는 비대칭이 생긴다.
    expect(terminalKeyAction(key({ key: 'Process', code: 'KeyV', ctrlKey: true }))).toBe('paste');
    expect(terminalKeyAction(key({ key: 'Process', code: 'KeyC', ctrlKey: true }))).toBe(
      'copy-if-selection',
    );
    expect(terminalKeyAction(key({ key: 'Unidentified', code: 'Insert', shiftKey: true }))).toBe(
      'paste',
    );
  });

  it('글자가 있으면 글자가 진실이다 — 드보락 같은 자판에서 물리 키를 앞세우면 안 된다', () => {
    // 드보락에서 'v' 를 치는 자리는 물리적으로 KeyK 다. 글자대로 붙여넣어야 한다.
    expect(terminalKeyAction(key({ key: 'v', code: 'KeyK', ctrlKey: true }))).toBe('paste');
    // 반대로 물리 KeyV 자리는 그 자판에서 다른 글자다 — 붙여넣기가 아니다.
    expect(terminalKeyAction(key({ key: '.', code: 'KeyV', ctrlKey: true }))).toBeNull();
  });

  it('Ctrl+Shift+A 는 모두 선택, Ctrl+Shift+K 는 버퍼 비우기 — 셸이 볼 수 없는 조합이다', () => {
    expect(terminalKeyAction(key({ key: 'A', ctrlKey: true, shiftKey: true }))).toBe('select-all');
    expect(terminalKeyAction(key({ key: 'K', ctrlKey: true, shiftKey: true }))).toBe('clear');
    // Shift 가 없으면 둘 다 셸의 것이다 (Ctrl+A 는 줄 처음, Ctrl+K 는 줄 끝까지 지우기).
    expect(terminalKeyAction(key({ key: 'a', ctrlKey: true }))).toBeNull();
    expect(terminalKeyAction(key({ key: 'k', ctrlKey: true }))).toBeNull();
  });

  it('그 밖의 조합은 건드리지 않는다', () => {
    expect(terminalKeyAction(key({ key: 'c' }))).toBeNull();
    expect(terminalKeyAction(key({ key: 'x', ctrlKey: true }))).toBeNull();
    expect(terminalKeyAction(key({ key: 'b', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(terminalKeyAction(key({ key: 'Insert', ctrlKey: true, shiftKey: true }))).toBeNull();
  });
});

describe('appOwnsKey', () => {
  // 전역 처리기(App.tsx)의 관문은 그대로여야 한다. 여기에 c/v 가 끼면 앱이 처리하지도 않을
  // 키에 대해 관문이 열려 버린다.
  it('클립보드 조합은 여전히 앱의 것이 아니다', () => {
    for (const k of ['c', 'v']) {
      expect(appOwnsKey({ ctrlKey: true, shiftKey: false, key: k } as KeyboardEvent)).toBe(false);
      expect(appOwnsKey({ ctrlKey: true, shiftKey: true, key: k } as KeyboardEvent)).toBe(false);
    }
  });

  it('기존 조합은 그대로 가져간다', () => {
    expect(appOwnsKey({ ctrlKey: true, shiftKey: true, key: 'p' } as KeyboardEvent)).toBe(true);
    expect(appOwnsKey({ ctrlKey: true, shiftKey: false, key: ',' } as KeyboardEvent)).toBe(true);
  });

  it('저장은 Ctrl+Shift+S 다 — Ctrl+S 는 셸이 보는 진짜 키(XOFF)라 넘겨야 한다', () => {
    expect(appOwnsKey({ ctrlKey: true, shiftKey: true, key: 'S' } as KeyboardEvent)).toBe(true);
    expect(appOwnsKey({ ctrlKey: true, shiftKey: false, key: 's' } as KeyboardEvent)).toBe(false);
  });

  it('모두 선택·버퍼 비우기는 터미널 안에서 풀리므로 앱의 것이 아니다', () => {
    // `terminalKeyAction` 이 가져가고, 전역 처리기는 지금처럼 모르는 채로 둔다.
    for (const k of ['a', 'k']) {
      expect(appOwnsKey({ ctrlKey: true, shiftKey: true, key: k } as KeyboardEvent)).toBe(false);
    }
  });

  it('새 세션(Ctrl+Shift+T)은 앱의 것 — 사이드바가 접혀 있어도 열려 있어야 하는 길이다', () => {
    expect(appOwnsKey({ ctrlKey: true, shiftKey: true, key: 'T' } as KeyboardEvent)).toBe(true);
    // Shift 없는 Ctrl+T 는 readline 의 transpose-chars 라 셸의 것이다.
    expect(appOwnsKey({ ctrlKey: true, shiftKey: false, key: 't' } as KeyboardEvent)).toBe(false);
  });

  it('전체화면 토글은 터미널 안에서도 앱이 가져간다 — 되돌릴 길이 있어야 한다', () => {
    expect(appOwnsKey({ ctrlKey: true, shiftKey: true, key: 'F' } as KeyboardEvent)).toBe(true);
    // Shift 없는 Ctrl+F 는 readline 의 커서 이동이라 셸의 것이다.
    expect(appOwnsKey({ ctrlKey: true, shiftKey: false, key: 'f' } as KeyboardEvent)).toBe(false);
  });

  it('세션 전환(Ctrl+Tab · Ctrl+Shift+Tab)은 앱의 것 — 셸은 그냥 Tab 과 구분하지 못한다', () => {
    expect(appOwnsKey(key({ key: 'Tab', ctrlKey: true }))).toBe(true);
    expect(appOwnsKey(key({ key: 'Tab', ctrlKey: true, shiftKey: true }))).toBe(true);
    // 그냥 Tab 은 셸의 완성이다.
    expect(appOwnsKey(key({ key: 'Tab' }))).toBe(false);
    expect(appOwnsKey(key({ key: 'Tab', shiftKey: true }))).toBe(false);
  });

  it('Alt+방향키는 옆 창으로 — AltGr(Ctrl+Alt)·Shift 가 섞이면 넘긴다', () => {
    for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      expect(appOwnsKey(key({ key: k, altKey: true }))).toBe(true);
      expect(appOwnsKey(key({ key: k, altKey: true, ctrlKey: true }))).toBe(false);
      expect(appOwnsKey(key({ key: k, altKey: true, shiftKey: true }))).toBe(false);
      expect(appOwnsKey(key({ key: k }))).toBe(false);
    }
    // Alt+글자는 readline 의 단어 이동(Alt+B/F) — 셸의 것이다.
    expect(appOwnsKey(key({ key: 'b', altKey: true }))).toBe(false);
  });

  it('AltGr(Ctrl+Alt)로 친 글자는 앱이 가져가지 않는다', () => {
    expect(appOwnsKey(key({ key: 'p', ctrlKey: true, shiftKey: true, altKey: true }))).toBe(false);
    expect(appOwnsKey(key({ key: '0', ctrlKey: true, altKey: true }))).toBe(false);
  });
});

describe('imeStrayControl', () => {
  /** 한글 입력 상태에서 크로미움이 주는 모양 — 글자 대신 `Process`, keyCode 229. */
  function ime(over: Partial<ImeKeyLike>): ImeKeyLike {
    return {
      type: 'keydown',
      key: 'Process',
      keyCode: 229,
      isComposing: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...over,
    };
  }

  it('IME 가 표시만 붙인 Ctrl+C 는 ^C 다 — xterm 이 버리면 npm run 이 멈추지 않는다', () => {
    expect(imeStrayControl(ime({ code: 'KeyC', ctrlKey: true }))).toBe('\x03');
  });

  it('IME 가 표시만 붙인 Esc 는 ESC 다 — claude 의 대화 창을 닫는 키', () => {
    expect(imeStrayControl(ime({ code: 'Escape' }))).toBe('\x1b');
    // key 만 Process 이고 keyCode 가 따로 와도 같다.
    expect(imeStrayControl(ime({ code: 'Escape', keyCode: 0 }))).toBe('\x1b');
  });

  it('조합 중이면 정말로 IME 의 키다', () => {
    expect(imeStrayControl(ime({ code: 'KeyC', ctrlKey: true, isComposing: true }))).toBeNull();
    expect(imeStrayControl(ime({ code: 'Escape', isComposing: true }))).toBeNull();
  });

  it('IME 가 손대지 않은 키는 xterm 이 알아서 보낸다', () => {
    expect(imeStrayControl(ime({ key: 'c', keyCode: 67, code: 'KeyC', ctrlKey: true }))).toBeNull();
    expect(imeStrayControl(ime({ key: 'Escape', keyCode: 27, code: 'Escape' }))).toBeNull();
  });

  it('다른 조합과 글자 키는 건드리지 않는다', () => {
    // Ctrl+Shift+C 는 복사, AltGr(Ctrl+Alt) 는 그 자판의 글자다.
    expect(imeStrayControl(ime({ code: 'KeyC', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(imeStrayControl(ime({ code: 'KeyC', ctrlKey: true, altKey: true }))).toBeNull();
    // Ctrl 없는 C 는 한글 자모다 — 조합의 몫이다.
    expect(imeStrayControl(ime({ code: 'KeyC' }))).toBeNull();
    expect(imeStrayControl(ime({ code: 'Escape', ctrlKey: true }))).toBeNull();
    expect(imeStrayControl(ime({ code: 'KeyV', ctrlKey: true }))).toBeNull();
  });

  it('keydown 이 아니면 아무것도 하지 않는다', () => {
    expect(imeStrayControl(ime({ type: 'keyup', code: 'KeyC', ctrlKey: true }))).toBeNull();
  });
});
