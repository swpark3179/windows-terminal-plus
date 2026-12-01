import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InlineEdit } from './InlineEdit';

afterEach(cleanup);

function setup(value = 'rterm') {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(<InlineEdit value={value} ariaLabel="이름" onSubmit={onSubmit} onCancel={onCancel} />);
  const input = screen.getByLabelText('이름') as HTMLInputElement;
  return { input, onSubmit, onCancel };
}

describe('제자리 이름 고치기', () => {
  it('뜨자마자 포커스를 받고 글을 통째로 골라 둔다', () => {
    const { input } = setup('rterm');
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(5);
  });

  it('엔터로 확정한다 — 한 번만', () => {
    const { input, onSubmit } = setup();
    fireEvent.change(input, { target: { value: 'API 서버' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('API 서버');
  });

  it('한글 조합 중의 엔터는 글자 확정이라 확정하지 않는다', () => {
    const { input, onSubmit } = setup();
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('Esc 는 취소 — 이어 오는 blur 로 확정되지 않는다', () => {
    const { input, onSubmit, onCancel } = setup();
    fireEvent.change(input, { target: { value: '버릴 이름' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('포커스가 빠지면 확정한다', () => {
    const { input, onSubmit } = setup();
    fireEvent.change(input, { target: { value: '빌드' } });
    fireEvent.blur(input);
    expect(onSubmit).toHaveBeenCalledWith('빌드');
  });

  it('키는 전역 처리기까지 가지 않는다 — Esc 가 오버레이 닫기로 새지 않게', () => {
    const { input } = setup();
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    fireEvent.keyDown(input, { key: 'ArrowLeft', altKey: true });
    window.removeEventListener('keydown', onWindow);
    expect(onWindow).not.toHaveBeenCalled();
  });
});
