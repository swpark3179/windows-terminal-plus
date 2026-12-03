//! 분할 · 병합 · 위치 교환 · 창 열기/닫기.
//!
//! 판정은 전부 `rterm-core` 가 한다. 프론트엔드는 드래그 중에도
//! `layout_merge_check` 를 불러 같은 규칙을 그대로 본다 — 규칙이 두 벌 존재하지 않는다.

use rterm_core::{
    layout, Launch, MergeVerdict, PaneKind, Session, Snapshot, SplitDir, SplitOrigin, TrackAxis,
};
use serde::Serialize;
use tauri::State;

use super::{mutate, read_snapshot, reveal};
use crate::state::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitResult {
    pub snapshot: Snapshot,
    /// 새로 생긴 빈 블럭 — 디자인처럼 곧바로 선택 상태로 만든다.
    pub new_pane_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    pub snapshot: Snapshot,
    /// 병합 후 남은 창. 이 창이 확장되어 나타난다.
    pub keep_id: String,
    /// 토스트 문구 — 예: "가로줄 3개 창 병합".
    pub message: String,
}

#[tauri::command]
pub fn layout_split(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
    dir: SplitDir,
) -> Result<SplitResult, String> {
    split_in(&state, &session_id, &pane_id, dir)
}

/// 분할 본체 — 명령 껍데기 없이 테스트에서 부를 수 있게 떼어 냈다.
///
/// 나눠 준 창이 터미널이면 새 빈 블럭에 **어디서 나왔는지**(`split_from`)를 적는다. 실제 폴더는
/// 그 블럭에 터미널을 열 때 다시 정한다(`open_terminal_in`) — 그 사이 `cd` 했으면 바뀐 폴더가 맞다.
/// 여기서 재 두는 폴더는 그 터미널이 그새 닫혔을 때만 쓰는 예비값이다.
fn split_in(
    state: &AppState,
    session_id: &str,
    pane_id: &str,
    dir: SplitDir,
) -> Result<SplitResult, String> {
    // 스냅샷 락을 잡기 **전에** 잰다 — `resolve_folder` 도 그 락을 잡는다.
    let origin_cwd = reveal::resolve_folder(state, pane_id, false).ok().map(|(_, d)| d);
    let new_pane_id = {
        let mut snap = state.snapshot.lock();
        let session = snap
            .session_mut(session_id)
            .ok_or_else(|| "세션을 찾을 수 없습니다".to_string())?;
        // 나눠 준 터미널의 셸 — 권한은 뺀다(관리자는 물려주지 않는다).
        let source_launch = session
            .pane(pane_id)
            .filter(|p| p.kind == PaneKind::Term)
            .map(|p| session.launch_of(p).without_elevation());
        let new_id = layout::split(session, pane_id, dir).map_err(|e| e.to_string())?;
        if let Some(launch) = source_launch {
            if let Some(fresh) = session.pane_mut(&new_id) {
                fresh.split_from = Some(SplitOrigin {
                    pane_id: pane_id.to_string(),
                    cwd: origin_cwd,
                    launch: Some(launch),
                });
            }
        }
        new_id
    };
    state.persist();
    Ok(SplitResult {
        snapshot: read_snapshot(state),
        new_pane_id,
    })
}

/// 드래그 중 매 hover 마다 호출된다. 상태를 바꾸지 않는 순수 판정.
#[tauri::command]
pub fn layout_merge_check(
    state: State<'_, AppState>,
    session_id: String,
    pane_ids: Vec<String>,
) -> Result<MergeVerdict, String> {
    let snap = state.snapshot.lock();
    let session = snap
        .session(&session_id)
        .ok_or_else(|| "세션을 찾을 수 없습니다".to_string())?;
    Ok(layout::merge_check(session, &pane_ids))
}

/// 드래그를 놓았을 때. 거부되면 레이아웃은 손대지 않고 사유만 돌려준다.
#[tauri::command]
pub fn layout_merge(
    state: State<'_, AppState>,
    session_id: String,
    pane_ids: Vec<String>,
) -> Result<MergeResult, String> {
    let plan = {
        let mut snap = state.snapshot.lock();
        let session = snap
            .session_mut(&session_id)
            .ok_or_else(|| "세션을 찾을 수 없습니다".to_string())?;
        layout::merge(session, &pane_ids).map_err(|r| r.message().to_string())?
    };

    // 병합으로 사라진 창은 정의상 빈 블럭이므로 PTY 가 딸려 있을 수 없다.
    // 그래도 혹시 남은 슬롯이 있으면 정리한다.
    for id in &pane_ids {
        if id != &plan.keep_id {
            state.kill_pane(id);
        }
    }

    state.persist();
    Ok(MergeResult {
        snapshot: read_snapshot(&state),
        keep_id: plan.keep_id.clone(),
        message: format!("{} {}개 창 병합", plan.axis.label(), plan.count),
    })
}

/// 창 경계를 끌어 만든 새 트랙 몫을 기록한다.
///
/// 드래그 중에는 프론트엔드가 화면만 먼저 바꾸고, 손을 뗄 때 한 번 여기로 보낸다.
/// 몫의 합은 그대로라 한 창이 커진 만큼 이웃이 작아진다.
#[tauri::command]
pub fn layout_set_weights(
    state: State<'_, AppState>,
    session_id: String,
    axis: TrackAxis,
    weights: Vec<f32>,
) -> Result<Snapshot, String> {
    mutate(&state, &session_id, |s| {
        layout::set_weights(s, axis, weights).map_err(|e| e.to_string())
    })
}

/// 모든 창을 다시 같은 크기로.
#[tauri::command]
pub fn layout_reset_weights(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<Snapshot, String> {
    mutate(&state, &session_id, |s| {
        layout::reset_weights(s);
        Ok(())
    })
}

#[tauri::command]
pub fn layout_swap(
    state: State<'_, AppState>,
    session_id: String,
    a: String,
    b: String,
) -> Result<Snapshot, String> {
    mutate(&state, &session_id, |s| {
        layout::swap(s, &a, &b).map_err(|e| e.to_string())
    })
}

/// 창을 닫아 빈 블럭으로. 터미널이면 셸도 함께 종료한다.
#[tauri::command]
pub fn pane_close(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
) -> Result<Snapshot, String> {
    state.kill_pane(&pane_id);
    mutate(&state, &session_id, |s| {
        layout::close_pane(s, &pane_id).map(|_| ()).map_err(|e| e.to_string())
    })
}

/// 빈 블럭을 터미널 자리로 바꾼다. 실제 셸 스폰은 프론트엔드가 xterm 을
/// 띄운 뒤 `pty_open` 으로 이어서 한다 — ConPTY 가 곧바로 커서 위치를 묻기 때문에
/// 답해 줄 xterm 이 먼저 준비돼 있어야 한다.
///
/// 터미널을 나눠 생긴 블럭이면 나눠 준 터미널이 **지금** 서 있는 폴더에서 뜬다 — 탐색기로 열기와
/// 같은 판정이다(셸이 지금 알려 주는 폴더 → 마지막으로 알던 폴더). 그 터미널이 그새 닫혔으면 나눌 때
/// 재 둔 폴더, 그것도 없거나 쓸 수 없으면(WSL 쪽 경로·사라진 폴더·네트워크 경로) 세션 설정의 폴더.
///
/// `launch` 는 화면에서 고른 터미널 종류 · 권한(`⌄` 목록 · 새 세션 · 팔레트). 오지 않았으면
/// [`default_launch_for`] — 화면의 "터미널 열기" 본 버튼에 적힌 것과 같은 규칙이다.
#[tauri::command]
pub fn pane_open_terminal(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
    launch: Option<Launch>,
) -> Result<Snapshot, String> {
    open_terminal_in(&state, &session_id, &pane_id, launch)
}

/// 이 빈 블럭에 "터미널 열기" 를 누르면 뜨는 것.
///
/// 터미널을 나눠 생긴 블럭이면 나눠 준 터미널의 **셸** 을, 아니면 세션 기본값의 셸을 쓴다. **권한은
/// 늘 세션 기본값** 이다 — 관리자 창을 나눴다고 새 칸이 저절로 관리자가 되지는 않는다(UAC 도 뜨지
/// 않는다). 화면 `lib/launch.ts` 의 `defaultLaunchFor` 가 같은 규칙으로 버튼에 이름을 적는다.
pub fn default_launch_for(session: &Session, pane_id: &str) -> Launch {
    let default = session.default_launch();
    let inherited = session
        .pane(pane_id)
        .and_then(|p| p.split_from.as_ref())
        .and_then(|o| o.launch.clone());
    match inherited {
        Some(l) => Launch {
            elevated: default.elevated,
            ..l
        }
        .normalized(),
        None => default,
    }
}

fn open_terminal_in(
    state: &AppState,
    session_id: &str,
    pane_id: &str,
    launch: Option<Launch>,
) -> Result<Snapshot, String> {
    let (origin, launch) = {
        let snap = state.snapshot.lock();
        let session = snap
            .session(session_id)
            .ok_or_else(|| "세션을 찾을 수 없습니다".to_string())?;
        let origin = session.pane(pane_id).and_then(|p| p.split_from.clone());
        let launch = launch.unwrap_or_else(|| default_launch_for(session, pane_id));
        (origin, launch)
    };
    let cwd = origin.and_then(|o| inherited_folder(state, &o));
    mutate(state, session_id, |s| {
        layout::open_terminal_with(s, pane_id, cwd.as_deref(), &launch).map_err(|e| e.to_string())
    })
}

/// 터미널 창의 셸 · 권한을 고친다. 앱을 다시 켜 기다리던 관리자 창을 "사용자 모드로 열기" 할 때 쓴다.
/// 셸이 돌고 있는 창에는 쓰지 않는다 — 다음에 띄울 때부터의 값이다.
#[tauri::command]
pub fn pane_set_launch(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
    launch: Launch,
) -> Result<Snapshot, String> {
    if state.terminals.lock().get(&pane_id).is_some_and(|t| t.pty.is_alive()) {
        return Err("돌고 있는 셸의 권한은 바꿀 수 없습니다".into());
    }
    let launch = launch.normalized();
    mutate(&state, &session_id, |s| {
        let pane = s
            .pane_mut(&pane_id)
            .ok_or_else(|| "창을 찾을 수 없습니다".to_string())?;
        if pane.kind != PaneKind::Term {
            return Err("터미널 창이 아닙니다".into());
        }
        pane.title = layout::terminal_title(&launch);
        pane.launch = Some(launch);
        Ok(())
    })
}

/// 나눠 준 터미널에게서 물려받을 폴더. 없으면 `None` — 세션 폴더에서 뜬다.
fn inherited_folder(state: &AppState, origin: &SplitOrigin) -> Option<String> {
    let source_alive = {
        let snap = state.snapshot.lock();
        snap.sessions
            .iter()
            .filter_map(|s| s.pane(&origin.pane_id))
            .any(|p| p.kind == PaneKind::Term)
    };
    if source_alive {
        if let Ok((_, dir)) = reveal::resolve_folder(state, &origin.pane_id, false) {
            return Some(dir);
        }
    }
    // 나눠 준 터미널이 닫혔거나 아무 폴더도 모른다 — 나눌 때 재 둔 폴더. 그새 지워졌을 수 있어 다시 본다.
    origin
        .cwd
        .as_deref()
        .and_then(|d| reveal::validate(d).ok())
        .map(str::to_string)
}

/// 창 하나만 세션 영역 가득 보여 준다 (전체화면). `pane_id` 가 `None` 이면 창 모드로 돌아간다.
///
/// 격자는 그대로 남으므로 창 모드로 돌아오면 나눠 두었던 배치가 그대로 살아난다.
#[tauri::command]
pub fn pane_set_full(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: Option<String>,
) -> Result<Snapshot, String> {
    mutate(&state, &session_id, |s| {
        layout::set_full(s, pane_id.as_deref()).map_err(|e| e.to_string())
    })
}

#[tauri::command]
pub fn pane_set_zoom(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
    zoom: u32,
) -> Result<Snapshot, String> {
    mutate(&state, &session_id, |s| {
        let pane = s
            .pane_mut(&pane_id)
            .ok_or_else(|| "창을 찾을 수 없습니다".to_string())?;
        pane.zoom = zoom.clamp(9, 34);
        Ok(())
    })
}

#[tauri::command]
pub fn pane_set_md_mode(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
    mode: rterm_core::MdMode,
) -> Result<Snapshot, String> {
    mutate(&state, &session_id, |s| {
        let pane = s
            .pane_mut(&pane_id)
            .ok_or_else(|| "창을 찾을 수 없습니다".to_string())?;
        pane.mode = Some(mode);
        Ok(())
    })
}

/// 제목줄에 실을 사용자 제목의 최대 길이(글자). 더 길면 자른다 — 제목줄은 어차피 한 줄이다.
const MAX_CUSTOM_TITLE: usize = 80;

/// 사용자가 친 제목을 스냅샷에 남길 모양으로 다듬는다. 비면 `None` — 기본 표시(pwd · 파일 이름)로.
///
/// 제어문자와 방향 전환 문자(U+202A~202E · U+2066~2069 · U+200E/F)는 걷어낸다. 붙여 넣은 글에 섞여
/// 들어오면 제목줄 배치가 깨지거나 보이는 순서가 뒤집힌다(`lib/termText.ts` 와 같은 자세).
fn clean_custom_title(raw: Option<String>) -> Option<String> {
    let raw = raw?;
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| {
            !c.is_control()
                && !matches!(*c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(MAX_CUSTOM_TITLE).collect::<String>().trim_end().to_string())
}

/// 창 제목을 바꾼다. `None`·빈 값이면 기본 표시로 되돌린다.
#[tauri::command]
pub fn pane_set_custom_title(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
    title: Option<String>,
) -> Result<Snapshot, String> {
    let title = clean_custom_title(title);
    mutate(&state, &session_id, |s| {
        let pane = s
            .pane_mut(&pane_id)
            .ok_or_else(|| "창을 찾을 수 없습니다".to_string())?;
        pane.custom_title = title;
        Ok(())
    })
}

/// 창 하나의 제목줄을 숨기거나 다시 보인다.
#[tauri::command]
pub fn pane_set_header_hidden(
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
    hidden: bool,
) -> Result<Snapshot, String> {
    mutate(&state, &session_id, |s| {
        let pane = s
            .pane_mut(&pane_id)
            .ok_or_else(|| "창을 찾을 수 없습니다".to_string())?;
        pane.header_hidden = hidden;
        Ok(())
    })
}

/// 세션의 모든 창 제목줄을 한꺼번에. 빈 블럭에도 적어 두어 거기 무엇을 열면 그대로 따른다.
#[tauri::command]
pub fn session_set_headers_hidden(
    state: State<'_, AppState>,
    session_id: String,
    hidden: bool,
) -> Result<Snapshot, String> {
    mutate(&state, &session_id, |s| {
        for pane in &mut s.panes {
            pane.header_hidden = hidden;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// 테스트마다 따로 쓰는 설정 폴더와, 터미널이 서 있을 진짜 폴더들.
    struct Fixture {
        root: PathBuf,
        state: AppState,
        session_id: String,
        term_id: String,
    }

    impl Fixture {
        /// 터미널 하나가 세션을 채운 처음 상태(`Snapshot::seed`). 그 터미널은 `a` 폴더에 서 있다.
        fn new(tag: &str) -> Self {
            let root = std::env::temp_dir().join(format!("rterm-split-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            for d in ["a", "b", "home"] {
                std::fs::create_dir_all(root.join(d)).unwrap();
            }
            let state = AppState::new(root.join("config"), root.join("home").to_string_lossy().into());
            let (session_id, term_id) = {
                let mut snap = state.snapshot.lock();
                let a = root.join("a").to_string_lossy().to_string();
                let session = &mut snap.sessions[0];
                let term = &mut session.panes[0];
                assert_eq!(term.kind, PaneKind::Term, "처음 세션은 터미널 하나로 연다");
                term.cwd = Some(a);
                (session.id.clone(), term.id.clone())
            };
            Fixture { root, state, session_id, term_id }
        }

        fn dir(&self, name: &str) -> String {
            self.root.join(name).to_string_lossy().to_string()
        }

        /// 셸이 `cd` 해서 다음 명령 때 스냅샷에 새 폴더가 실린 상황.
        fn cd(&self, pane_id: &str, dir: &str) {
            let mut snap = self.state.snapshot.lock();
            snap.sessions[0].pane_mut(pane_id).unwrap().cwd = Some(dir.to_string());
        }

        fn pane(&self, id: &str) -> rterm_core::Pane {
            self.state.snapshot.lock().sessions[0].pane(id).unwrap().clone()
        }

        fn split(&self) -> String {
            split_in(&self.state, &self.session_id, &self.term_id, SplitDir::LeftRight)
                .unwrap()
                .new_pane_id
        }

        fn open(&self, id: &str) -> Option<String> {
            open_terminal_in(&self.state, &self.session_id, id, None).unwrap();
            self.pane(id).cwd
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn a_block_split_from_a_terminal_remembers_where_it_came_from() {
        let f = Fixture::new("remember");
        let b = f.split();
        let origin = f.pane(&b).split_from.expect("나눠 준 터미널을 기억해야 한다");
        assert_eq!(origin.pane_id, f.term_id);
        assert_eq!(origin.cwd.as_deref(), Some(f.dir("a").as_str()), "나눌 때의 폴더를 예비값으로");
    }

    #[test]
    fn the_new_terminal_starts_where_the_source_terminal_is_now() {
        // 나눈 뒤 원래 터미널에서 `cd` 했다면 바뀐 폴더가 맞다 — 탐색기로 열기와 같은 판정이다.
        let f = Fixture::new("now");
        let b = f.split();
        f.cd(&f.term_id, &f.dir("b"));
        assert_eq!(f.open(&b).as_deref(), Some(f.dir("b").as_str()));
        assert_eq!(f.pane(&b).split_from, None, "물려받기는 한 번뿐이다");
    }

    #[test]
    fn other_layout_changes_in_between_do_not_lose_it() {
        // 예전에는 화면 상태라 경계를 끌어 크기만 바꿔도 잊었다.
        let f = Fixture::new("between");
        let b = f.split();
        mutate(&f.state, &f.session_id, |s| {
            layout::set_weights(s, rterm_core::TrackAxis::Col, vec![1.4, 0.6]).map_err(|e| e.to_string())
        })
        .unwrap();
        mutate(&f.state, &f.session_id, |s| {
            layout::swap(s, &f.term_id, &b).map_err(|e| e.to_string())
        })
        .unwrap();
        assert_eq!(f.open(&b).as_deref(), Some(f.dir("a").as_str()));
    }

    #[test]
    fn a_closed_source_falls_back_to_the_folder_seen_at_split_time() {
        let f = Fixture::new("closed");
        let b = f.split();
        mutate(&f.state, &f.session_id, |s| {
            layout::close_pane(s, &f.term_id).map(|_| ()).map_err(|e| e.to_string())
        })
        .unwrap();
        assert_eq!(f.open(&b).as_deref(), Some(f.dir("a").as_str()));
    }

    #[test]
    fn folders_that_cannot_be_used_fall_back_to_the_session_folder() {
        let f = Fixture::new("unusable");
        let b = f.split();
        // 나눈 뒤 원래 터미널이 WSL 쪽 경로로 갔고, 예비값 폴더도 지워졌다.
        f.cd(&f.term_id, "/home/me/project");
        std::fs::remove_dir_all(f.root.join("a")).unwrap();
        assert_eq!(f.open(&b), None, "세션 폴더(`pty_open` 의 기본값)에서 뜬다");
    }

    #[test]
    fn a_network_path_is_never_inherited() {
        // 존재 확인만으로도 그 호스트에 붙으러 가 인증 정보를 흘린다 — 탐색기로 열기와 같이 막는다.
        let f = Fixture::new("unc");
        f.cd(&f.term_id, "\\\\evil.tld\\share");
        let b = f.split();
        assert_eq!(f.pane(&b).split_from.unwrap().cwd, None);
        assert_eq!(f.open(&b), None);
    }

    #[test]
    fn a_block_split_from_something_else_inherits_nothing() {
        let f = Fixture::new("plain");
        let b = f.split();
        // 빈 블럭을 다시 나누면 — 나눠 준 것이 터미널이 아니다.
        let c = split_in(&f.state, &f.session_id, &b, SplitDir::TopBottom)
            .unwrap()
            .new_pane_id;
        assert_eq!(f.pane(&c).split_from, None);
        assert_eq!(f.open(&c), None);
    }

    fn set_launch(f: &Fixture, id: &str, launch: Launch) {
        f.state.snapshot.lock().sessions[0].pane_mut(id).unwrap().launch = Some(launch);
    }

    fn admin(shell: rterm_core::Shell) -> Launch {
        Launch {
            elevated: true,
            ..Launch::new(shell)
        }
    }

    #[test]
    fn a_split_block_follows_the_source_shell_but_never_its_admin_rights() {
        // 관리자 창을 나눴다고 새 칸이 저절로 관리자가 되지는 않는다 — UAC 도 뜨지 않는다.
        let f = Fixture::new("launch-inherit");
        set_launch(&f, &f.term_id, admin(rterm_core::Shell::Cmd));
        let b = f.split();
        assert_eq!(
            f.pane(&b).split_from.unwrap().launch,
            Some(Launch::new(rterm_core::Shell::Cmd)),
            "권한을 뺀 셸을 기억한다"
        );
        f.open(&b);
        assert_eq!(f.pane(&b).launch, Some(Launch::new(rterm_core::Shell::Cmd)));
    }

    #[test]
    fn admin_rights_for_a_split_block_come_from_the_session_default() {
        // 세션 설정에서 "관리자로 열기" 를 켜 두었다면 그것은 사용자가 고른 것이다.
        let f = Fixture::new("launch-session-admin");
        set_launch(&f, &f.term_id, Launch::new(rterm_core::Shell::Gitbash));
        let b = f.split();
        f.state.snapshot.lock().sessions[0].elevated = true;
        f.open(&b);
        assert_eq!(f.pane(&b).launch, Some(admin(rterm_core::Shell::Gitbash)));
    }

    #[test]
    fn a_block_that_was_not_split_from_a_terminal_uses_the_session_default() {
        let f = Fixture::new("launch-default");
        let b = f.split();
        let c = split_in(&f.state, &f.session_id, &b, SplitDir::TopBottom)
            .unwrap()
            .new_pane_id;
        f.state.snapshot.lock().sessions[0].set_default_launch(Launch {
            shell: rterm_core::Shell::Wsl,
            distro: Some("Debian".into()),
            elevated: false,
        });
        let snap = f.state.snapshot.lock().clone();
        assert_eq!(
            default_launch_for(&snap.sessions[0], &c).distro.as_deref(),
            Some("Debian")
        );
    }

    #[test]
    fn a_chosen_launch_beats_every_default() {
        let f = Fixture::new("launch-chosen");
        let b = f.split();
        let chosen = admin(rterm_core::Shell::Powershell);
        open_terminal_in(&f.state, &f.session_id, &b, Some(chosen.clone())).unwrap();
        let pane = f.pane(&b);
        assert_eq!(pane.launch, Some(chosen));
        assert_eq!(pane.title, "powershell · 관리자 터미널");
    }

    #[test]
    fn a_custom_title_is_trimmed_cleaned_and_capped() {
        let t = |v: &str| clean_custom_title(Some(v.into()));
        assert_eq!(t("  API 서버  ").as_deref(), Some("API 서버"));
        assert_eq!(t("   "), None, "비면 기본 표시로");
        assert_eq!(clean_custom_title(None), None);
        assert_eq!(t("줄\n바꿈\t탭").as_deref(), Some("줄 바꿈 탭"), "한 줄로 편다");
        assert_eq!(t("a\u{1b}[31mb").as_deref(), Some("a[31mb"), "제어문자는 걷어낸다");
        assert_eq!(t("\u{202e}evil\u{2066}").as_deref(), Some("evil"), "방향 전환 문자도");
        let long = "가".repeat(200);
        assert_eq!(t(&long).unwrap().chars().count(), MAX_CUSTOM_TITLE);
    }

    #[test]
    fn hiding_all_headers_touches_every_pane_of_the_session() {
        let f = Fixture::new("headers");
        let b = f.split();
        mutate(&f.state, &f.session_id, |s| {
            for pane in &mut s.panes {
                pane.header_hidden = true;
            }
            Ok(())
        })
        .unwrap();
        assert!(f.pane(&b).header_hidden);
        assert!(f.pane(&f.term_id).header_hidden);
    }
}
