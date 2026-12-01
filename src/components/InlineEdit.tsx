import { useEffect, useRef, useState } from 'react';

/**
 * 제자리에서 이름 고치기 — 창 제목줄의 제목, 세션 탭의 이름.
 *
 * - 뜨자마자 포커스를 받고 글을 통째로 골라 둔다. 그대로 치면 덮어써진다.
 * - **엔터 · 포커스가 빠지면 확정**, `Esc` 는 취소. 한글 조합 중의 엔터는 글자 확정이라 확정으로
 *   삼지 않는다(`TextField` 와 같은 규칙).
 * - 취소한 뒤에 이어 오는 blur 로 확정되지 않게, 끝났는지를 스스로 기억한다.
 *
 * 키 입력은 여기서 멈춘다 — 전역 처리기(`App.tsx`)가 `Esc` 로 오버레이를 닫거나 방향키를 가져가지
 * 않게. 마우스 누름도 멈춘다 — 창의 `mousedown`(창 고르기·병합 드래그)이 끼어들지 않게.
 */
export function InlineEdit({
  value,
  placeholder,
  className,
  ariaLabel,
  onSubmit,
  onCancel,
}: {
  value: string;
  placeholder?: string;
  className?: string;
  ariaLabel: string;
  onSubmit: (next: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onSubmit(ref.current?.value ?? text);
    else onCancel();
  };

  return (
    <input
      ref={ref}
      className={className}
      aria-label={ariaLabel}
      value={text}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        } else if (e.key === 'Enter' && !composing.current && !e.nativeEvent.isComposing) {
          e.preventDefault();
          finish(true);
        }
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
    />
  );
}
