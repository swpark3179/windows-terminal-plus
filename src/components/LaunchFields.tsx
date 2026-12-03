import { FALLBACK_DEFAULTS, elevationVerdict, optionKey, terminalOptions } from '../lib/launch';
import { useStore } from '../state/store';
import type { ElevationBackend, Launch } from '../state/types';

/**
 * 터미널 종류 select 와 `관리자 권한으로 열기` 체크 — 새 세션 창 · 세션 설정 · 앱 기본값이 함께 쓴다.
 *
 * 목록은 이 PC 에서 찾은 것(`profiles`)이고, 지금 값이 목록에 없으면 "찾지 못함" 으로 따로 보인다.
 * 관리자를 띄울 도구가 없으면 체크를 끄고 까닭을 적는다 — 이미 켜져 있던 것은 끌 수 있게 둔다.
 */
export function LaunchFields({
  label,
  value,
  onChange,
  ssh = true,
  backend,
}: {
  label: string;
  value: Launch;
  onChange: (launch: Launch) => void;
  /** SSH 를 목록에 둘지 — 호스트를 받을 칸이 없는 곳(새 세션 · 앱 기본값)에서는 뺀다. */
  ssh?: boolean;
  /** 아직 저장하지 않은 도구 설정. 없으면 저장된 앱 기본값의 것. */
  backend?: ElevationBackend;
}) {
  const profiles = useStore((s) => s.profiles);
  const elevation = useStore((s) => s.elevation);
  const defaults = useStore((s) => s.snapshot?.defaults);

  const options = terminalOptions(profiles, value, { ssh });
  const key = optionKey(options, profiles, value);
  const base = defaults ?? FALLBACK_DEFAULTS;
  const verdict = elevationVerdict(elevation, backend ? { ...base, elevationBackend: backend } : base);
  const appElevated = !!elevation?.appElevated;
  const remote = value.shell === 'ssh';
  const checked = !remote && !!value.elevated;
  const disabled = remote || appElevated || (!verdict.ok && !checked);

  const note = remote
    ? 'SSH 는 원격 기계라 이쪽 관리자 권한이 뜻이 없습니다'
    : appElevated
      ? '앱이 관리자로 실행 중 · 모든 터미널이 관리자입니다'
      : !verdict.ok
        ? verdict.reason
        : checked
          ? '열 때마다 UAC 확인이 뜹니다 · 앱을 다시 켜면 버튼을 눌러야 다시 열립니다'
          : null;

  return (
    <div className="launch-fields">
      <label className="field">
        <span className="field__label">{label}</span>
        <select
          value={key}
          onChange={(e) => {
            const picked = options.find((o) => o.key === e.target.value);
            if (!picked) return;
            const elevated = picked.launch.shell !== 'ssh' && !!value.elevated;
            onChange({ ...picked.launch, elevated });
          }}
        >
          {options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className={`check${disabled ? ' check--off' : ''}`} title={note ?? undefined}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, elevated: e.target.checked })}
        />
        <span>🛡 관리자 권한으로 열기</span>
      </label>
      {note && <div className="launch-fields__note">{note}</div>}
    </div>
  );
}
