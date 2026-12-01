/**
 * 단축키 도움말(상태바의 `? 단축키`)에 싣는 목록. README 의 단축키 표와 같은 내용이다.
 *
 * 판정은 여기 있지 않다 — 앱이 가져가는 조합은 `lib/keys.ts`, 터미널 안의 조합은
 * `terminalKeyAction` 이 정한다. 이것은 보여 주기만 한다.
 */

export interface ShortcutGroup {
  title: string;
  items: { keys: string; label: string }[];
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: '세션',
    items: [
      { keys: 'Ctrl+Shift+T', label: '새 세션 — 이름 묻는 창' },
      { keys: 'Ctrl+Tab · Ctrl+Shift+Tab', label: '다음 · 이전 세션' },
      { keys: 'Ctrl+B · Ctrl+Shift+B', label: '세션 탭 자리 — 따로 한 줄 · 타이틀바 안' },
      { keys: 'Ctrl+,', label: '세션 설정' },
      { keys: '탭 더블클릭 · F2', label: '세션 이름 바꾸기' },
      { keys: '탭 우클릭 · ‹ ›', label: '세션 메뉴(세션 삭제는 여기서만) · 넘친 탭 넘겨 보기' },
    ],
  },
  {
    title: '창',
    items: [
      { keys: 'Alt+← ↑ → ↓', label: '옆 창으로 이동' },
      { keys: 'Ctrl+Shift+F', label: '고른 창 전체화면 · 창 모드' },
      { keys: 'Ctrl+E · Ctrl+Shift+E', label: '레이아웃 편집' },
      { keys: 'Ctrl+± · Ctrl+0 · Ctrl+휠', label: '창별 확대 · 100%' },
      { keys: '제목줄 더블클릭', label: '전체화면 전환' },
      { keys: '우클릭', label: '창 메뉴 — 분할 · 제목 바꾸기 · 제목줄 숨기기' },
    ],
  },
  {
    title: '터미널',
    items: [
      { keys: 'Ctrl+C · Ctrl+V', label: '복사(선택이 있을 때) · 붙여넣기' },
      { keys: 'Ctrl+Shift+C · Ctrl+Shift+V', label: '복사 · 붙여넣기' },
      { keys: 'Shift+Enter · Ctrl+Enter', label: '줄바꿈 (claude · codex)' },
      { keys: 'Ctrl+Shift+A · Ctrl+Shift+K', label: '모두 선택 · 스크롤백 비우기' },
      { keys: 'Ctrl+클릭', label: '주소를 브라우저로' },
    ],
  },
  {
    title: '그 밖',
    items: [
      { keys: 'Ctrl+Shift+P', label: '명령 팔레트' },
      { keys: 'Ctrl+Shift+S · Ctrl+S', label: '파일 저장 (터미널 밖에서는 Ctrl+S 도)' },
      { keys: 'Esc', label: '열린 오버레이 닫기' },
    ],
  },
];
