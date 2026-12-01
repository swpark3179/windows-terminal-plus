import { useExitMotion } from '../lib/motion';
import { SHORTCUTS } from '../lib/shortcuts';
import { useStore } from '../state/store';

/** 단축키 도움말 — 상태바의 `? 단축키` · 명령 팔레트에서 연다. `Esc` · 바깥 누르기로 닫는다. */
export function ShortcutHelp() {
  const open = useStore((s) => s.help);
  const close = useStore((s) => s.closeHelp);
  const exitRef = useExitMotion<HTMLDivElement>();

  if (!open) return null;

  return (
    <div className="scrim scrim--settings" ref={exitRef} onMouseDown={close}>
      <div
        className="card help"
        role="dialog"
        aria-label="단축키"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="settings__head">
          <div className="settings__title">단축키</div>
          <div className="spacer" />
          <button className="close-x" title="닫기 · Esc" onClick={close}>
            ✕
          </button>
        </div>
        <div className="help__body">
          {SHORTCUTS.map((group) => (
            <section key={group.title} className="help__group">
              <div className="settings__section-label">{group.title}</div>
              {group.items.map((item) => (
                <div className="help__row" key={item.keys}>
                  <kbd className="help__keys">{item.keys}</kbd>
                  <span className="help__label">{item.label}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
