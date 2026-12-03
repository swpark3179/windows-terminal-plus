//! 셸 스폰과 입출력 중계.
//!
//! 흐름: PTY → (rterm-term 코어에 반영) + (Channel 로 xterm.js 에 raw 전달)
//!       xterm.js → `pty_write` → PTY

use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use rterm_core::{AiKind, Launch, Pane, PaneKind, Session, Shell, SCROLLBACK_LINES};
use rterm_pty::{PtyHandle, SpawnSpec};
use rterm_term::TermCore;
use serde::Serialize;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Emitter, State};

use crate::elevation::{self, Plan, Tool};
use crate::shellinit::{self, ShellInit};
use crate::state::{AppState, DataSink, ShellMeta, ShellMetaRef, TerminalSlot};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnResult {
    /// 화면에 다시 그릴 내용(ANSI). 새로 연 터미널이면 비어 있다.
    pub restored: String,
    /// 복원됐음을 알리는 머리글 — 디자인의 "세션 복원 완료" 줄.
    pub banner: String,
    /// 이미 돌고 있던 셸에 화면만 다시 붙였는지. false 면 새로 띄운 것.
    pub attached: bool,
    /// 끄기 전에 돌던 AI 를 대신 다시 띄우는 중이면 그 종류. 창 제목줄이 잠깐 알려 준다.
    pub resumed: Option<AiKind>,
    /// 관리자 창이라 **띄우지 않고** 기다리는 중 — 화면이 "관리자로 다시 열기" 를 보여 준다.
    /// 앱을 다시 켤 때 UAC 창이 여러 개 한꺼번에 뜨지 않게 한다(`should_hold`).
    pub held: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExitEvent {
    pub pane_id: String,
    pub code: u32,
    /// 끝난 까닭을 우리가 알 때 — `elevationCancelled`: 관리자 권한 확인(UAC)을 취소했다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

/// 셸이 알려 준 작업 폴더가 **바뀌었을 때** (`pty://cwd`). 창 제목줄이 이 값을 보여 준다.
///
/// 폴더를 읽어 내는 규칙은 `rterm-term::osc` 한 곳에만 있다 — 화면은 받은 값을 그대로 쓴다.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CwdEvent {
    pub pane_id: String,
    pub cwd: String,
}

/// 화면이 붙어 있지 않은 터미널에서 벨·알림이 왔다 (`pty://bell`). 그 세션 탭에 점이 찍힌다.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BellEvent {
    pub pane_id: String,
}

/// "버퍼 지우기" 시퀀스 — 프론트엔드의 `CLEAR_BUFFER_SEQ` 와 **같은 값이어야 한다.**
const CLEAR_BUFFER_SEQ: &[u8] = b"\x1b[H\x1b[2J\x1b[3J";

/// PATH 에 실행 파일이 있는지 본다. pwsh 가 없는 PC 에서 기본 powershell 로 물러나기 위함.
/// 앱 실행 별칭(스토어판 pwsh)도 잡히게 `profiles::sys` 의 판정을 쓴다.
fn program_exists(name: &str) -> bool {
    crate::profiles::sys::find_in_path(name).is_some()
}

/// 관리자 PowerShell 에 앞서 실행할 것 — 환경변수와 작업 폴더.
///
/// 권한 상승 도구가 이것들을 관리자 프로세스에 넘기는지는 도구마다 다르다. `-Command` 에 실으면
/// 반드시 넘어간다. 값은 홑따옴표 문자열로만 넣는다(`'` 는 `''`) — 사용자가 친 값이 명령이 되지 않게.
fn powershell_prelude(env: &[(String, String)], cwd: Option<&str>) -> String {
    let q = |v: &str| format!("'{}'", v.replace('\'', "''"));
    let mut out = String::new();
    for (k, v) in env {
        out.push_str(&format!(
            "[Environment]::SetEnvironmentVariable({}, {}); ",
            q(k),
            q(v)
        ));
    }
    if let Some(dir) = cwd.filter(|d| !d.is_empty()) {
        out.push_str(&format!("Set-Location -LiteralPath {}; ", q(dir)));
    }
    out
}

/// PowerShell 인자에 앞말(`prelude`)을 끼운다. 셸 통합이 있으면 그 `-Command` 앞에, 없으면 새로.
fn powershell_args(init_args: &[String], prelude: &str) -> Vec<String> {
    if prelude.is_empty() {
        return if init_args.is_empty() {
            vec!["-NoLogo".into()]
        } else {
            init_args.to_vec()
        };
    }
    let mut args = init_args.to_vec();
    match args.iter().position(|a| a.eq_ignore_ascii_case("-Command")) {
        Some(i) if i + 1 < args.len() => {
            args[i + 1] = format!("{prelude}{}", args[i + 1]);
        }
        _ => {
            args = vec![
                "-NoLogo".into(),
                "-NoExit".into(),
                "-Command".into(),
                prelude.trim_end().trim_end_matches(';').to_string(),
            ];
        }
    }
    args
}

/// 이 창을 어느 폴더에서 띄울지 정한다.
///
/// 창이 기억하는 폴더(셸이 OSC 로 알려 준 마지막 위치)를 우선하고, 그 폴더가 사라졌으면
/// 세션 설정의 기본 폴더로 돌아간다.
///
/// `is_dir()` 검사를 **여기서** 해야 한다. `PtyHandle::spawn` 은 없는 폴더를 조용히 버리는데,
/// 그러면 셸이 세션 폴더가 아니라 **앱의 폴더** 에서 뜬다.
fn resolve_cwd(session: &Session, pane: Option<&Pane>) -> (String, bool) {
    let remembered = pane
        .and_then(|p| p.cwd.as_deref())
        .map(str::trim)
        .filter(|d| !d.is_empty());

    match remembered {
        Some(dir) if std::path::Path::new(dir).is_dir() => (dir.to_string(), false),
        // 기억은 하고 있었지만 폴더가 없어졌다 — 물러섰다는 사실을 배너로 알린다.
        Some(_) => (session.cwd.clone(), true),
        None => (session.cwd.clone(), false),
    }
}

/// 세션 설정 + 이 창의 셸 · 권한(`launch`) + 기억하는 폴더로 실제 셸 명령을 만든다.
///
/// `program` 은 설치된 터미널 목록(`profiles`)이 찾아 둔 실행 파일 — 없으면 평범한 이름으로 물러선다.
/// `restoring` 은 복원 스폰인지 — WSL 은 이때만 `--cd` 를 쓴다(아래 참조).
/// 관리자로 감싸는 것은 호출부가 이 뒤에 한다(`elevation::wrap`). 여기서는 감싸질 것을 알고
/// 꼭 필요한 것(셸 통합 · 폴더 · 환경변수)을 인자로도 싣는다.
#[allow(clippy::too_many_arguments)]
fn shell_spec(
    session: &Session,
    launch: &Launch,
    program: Option<&str>,
    cwd: &str,
    restoring: bool,
    init: Option<ShellInit>,
    cols: u16,
    rows: u16,
) -> Result<SpawnSpec, String> {
    let init = init.unwrap_or_default();
    let elevated = launch.elevated;
    let mut set_cwd = true;
    // 관리자 셸에 인자로 실을 환경변수 — 셸 통합 · 터미널 종류 · 세션 설정 순(나중 것이 이긴다).
    let mut env: Vec<(String, String)> = vec![
        ("TERM".into(), "xterm-256color".into()),
        ("COLORTERM".into(), "truecolor".into()),
    ];
    env.extend(init.env.iter().cloned());
    for e in &session.env {
        if !e.k.trim().is_empty() {
            env.push((e.k.trim().to_string(), e.v.clone()));
        }
    }

    let mut spec = match launch.shell {
        Shell::Pwsh | Shell::Powershell => {
            if cfg!(windows) {
                let prog = match (launch.shell, program) {
                    (_, Some(p)) => p.to_string(),
                    // PowerShell 7 이 없으면 Windows 기본 powershell 로.
                    (Shell::Pwsh, None) if program_exists("pwsh.exe") => "pwsh.exe".into(),
                    _ => "powershell.exe".into(),
                };
                let prelude = if elevated {
                    powershell_prelude(&env, Some(cwd))
                } else {
                    String::new()
                };
                let mut spec = SpawnSpec::new(prog);
                // 셸 통합 인자에 -NoLogo 가 이미 들어 있다.
                for a in powershell_args(&init.args, &prelude) {
                    spec = spec.arg(a);
                }
                spec
            } else {
                SpawnSpec::new(program.unwrap_or("pwsh"))
            }
        }
        Shell::Cmd => {
            if cfg!(windows) {
                let mut spec = SpawnSpec::new(program.unwrap_or("cmd.exe"));
                // 관리자 cmd 는 셸 통합을 환경변수(`PROMPT`)가 아니라 인자로도 싣는다.
                if elevated && !init.env.is_empty() {
                    for a in shellinit::cmd_prompt_args() {
                        spec = spec.arg(a);
                    }
                }
                spec
            } else {
                SpawnSpec::new("/bin/sh")
            }
        }
        Shell::Wsl => {
            if cfg!(windows) {
                let mut spec = SpawnSpec::new(program.unwrap_or("wsl.exe"));
                if let Some(distro) = launch.distro.as_deref() {
                    spec = spec.arg("-d").arg(distro);
                }
                // WSL 안에서 기록된 폴더는 `/home/u/x` 꼴이라 윈도우 쪽 CommandBuilder::cwd()
                // 에 줄 수 없다. `--cd` 가 그 일을 대신한다. 최신 WSL 이 필요한 인자라
                // 복원할 때만 쓴다 — 평범한 새 창이 이 길로 들어가 실패하지 않도록.
                // 관리자 창은 도구가 작업 폴더를 넘기지 않을 수 있어 늘 `--cd` 로 싣는다.
                if (restoring && cwd.starts_with('/')) || (elevated && !cwd.is_empty()) {
                    spec = spec.arg("--cd").arg(cwd);
                    set_cwd = !cwd.starts_with('/');
                }
                spec
            } else {
                SpawnSpec::new("/bin/bash")
            }
        }
        Shell::Gitbash => {
            if cfg!(windows) {
                let prog = program
                    .ok_or_else(|| "Git Bash 를 찾을 수 없습니다 — Git for Windows 를 설치하세요".to_string())?;
                SpawnSpec::new(prog).arg("--login").arg("-i")
            } else {
                SpawnSpec::new("/bin/bash")
            }
        }
        Shell::Ssh => {
            let host = session.ssh_host.trim();
            if host.is_empty() {
                return Err("SSH 호스트를 세션 설정에 입력하세요".into());
            }
            SpawnSpec::new(program.unwrap_or("ssh")).arg(host)
        }
    };

    if set_cwd {
        spec = spec.cwd(cwd);
    }
    spec = spec.size(cols, rows);
    if launch.shell == Shell::Gitbash {
        // 로그인 셸은 `/etc/profile` 이 HOME 으로 `cd` 한다 — 이 값이 있으면 지금 폴더에 머문다.
        spec = spec.env("CHERE_INVOKING", "1").env("MSYSTEM", "MINGW64");
    }
    // 셸 통합 환경변수를 먼저 얹는다 — 사용자가 설정 화면에서 같은 이름을 지정했다면
    // 그쪽이 이기는 것이 맞다.
    for (k, v) in env {
        spec = spec.env(k, v);
    }
    Ok(spec)
}

/// 관리자 창을 지금 띄우지 않고 기다릴지.
///
/// **관리자 셸은 사용자가 이번 실행에서 직접 연 경우에만 띄운다**(`elevate`). 앱을 다시 켜서 되살리는
/// 창 · 복제한 세션 · 스냅샷 초기화로 생긴 창은 UAC 창을 저절로 띄우지 않고 화면의 버튼을 기다린다.
/// 앱이 이미 관리자면 UAC 를 거치지 않으므로 기다릴 이유가 없다.
pub fn should_hold(launch: &Launch, app_elevated: bool, elevate: bool) -> bool {
    launch.elevated && !app_elevated && !elevate
}

/// 마커 한 덩어리를 반영한 결과 — 화면에 알릴 것만.
#[derive(Debug, Default, PartialEq, Eq)]
struct ShellUpdate {
    /// 폴더가 **바뀌었으면** 새 폴더. 프롬프트마다 같은 값이 오므로 그대로면 `None`.
    cwd: Option<String>,
    /// 알림(OSC 9 · 777)을 청했다.
    notify: bool,
}

/// 셸 통합 마커를 슬롯의 실시간 정보에 반영한다.
fn apply_shell_events(meta: &ShellMetaRef, events: &[rterm_term::ShellEvent]) -> ShellUpdate {
    let mut m = meta.lock();
    let mut update = ShellUpdate::default();
    for ev in events {
        match ev {
            rterm_term::ShellEvent::Cwd(path) => {
                m.integration = true;
                m.prompt_seq = m.prompt_seq.wrapping_add(1);
                if m.cwd.as_deref() != Some(path.as_str()) {
                    m.cwd = Some(path.clone());
                    update.cwd = Some(path.clone());
                }
            }
            rterm_term::ShellEvent::Notify => update.notify = true,
        }
    }
    update
}

/// 보는 사람이 없는 동안의 벨·알림을 **한 번만** 알리기로 한다. 이번에 알려야 하면 `true`.
fn raise_attention(meta: &ShellMetaRef) -> bool {
    let mut m = meta.lock();
    !std::mem::replace(&mut m.attention, true)
}

/// 셸 통합이 없는 셸(ssh 등)에서 첫 줄을 보내기 전에 주는 시간. 프롬프트가 뜰 틈이다.
const NO_MARKER_DELAY: Duration = Duration::from_millis(400);

/// 셸 통합이 있는 셸에서 첫 프롬프트를 기다리는 상한. 프로필이 무거운 pwsh 도 대개 이 안에 뜬다.
const FIRST_PROMPT_DEADLINE: Duration = Duration::from_secs(5);

/// 셸이 **첫** 프롬프트를 그릴 때까지 기다린다(셸 통합 마커 기준).
///
/// 예전에는 무조건 400ms 를 쉬고 보냈다. 프로필이 무거운 pwsh(oh-my-posh·conda·모듈 자동 로드)는
/// 그보다 늦게 뜨는데, 그 사이에 친 글자는 프로필이 읽어 가거나 프롬프트 앞에 섞여 복원할
/// `claude --continue` 가 실행되지 않는 일이 있었다. 마커가 끝내 오지 않아도 시간 안에 풀린다.
fn wait_for_first_prompt(meta: &ShellMetaRef, deadline: Duration) {
    let start = std::time::Instant::now();
    while start.elapsed() < deadline {
        if meta.lock().prompt_seq > 0 {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// 프롬프트가 한 번 더 돌아올 때까지 기다린다. 마커가 없는 셸에서도 반드시 시간 안에 풀린다.
fn wait_for_prompt(meta: &ShellMetaRef, deadline: Duration) {
    let start = std::time::Instant::now();
    let before = meta.lock().prompt_seq;
    while start.elapsed() < deadline {
        std::thread::sleep(Duration::from_millis(50));
        if meta.lock().prompt_seq != before {
            return;
        }
    }
}

/// 터미널 화면을 연다 — 이미 돌고 있는 셸이면 다시 붙이고, 없으면 새로 띄운다.
///
/// 세션을 오가면 xterm 컴포넌트가 사라졌다 다시 생기지만 셸은 계속 살아 있어야 하므로,
/// 먼저 기존 슬롯을 찾아 출력 채널만 갈아 끼운다.
///
/// 새로 띄우는 경로에서는 xterm 이 이미 준비돼 있어야 한다 —
/// ConPTY 는 시작하자마자 커서 위치(DSR)를 묻고 답이 올 때까지 아무것도 내보내지 않는다.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn pty_open(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    pane_id: String,
    cols: u16,
    rows: u16,
    on_data: Channel<Response>,
    elevate: Option<bool>,
) -> Result<SpawnResult, String> {
    // 1) 재연결 — 살아 있는 셸이 있으면 화면만 다시 붙인다.
    //
    // 화면 속 프로그램이 그대로 살아 있으므로 글자만이 아니라 **상태**까지 옮긴다 — 대체 화면·
    // 마우스 보고·커서 자리(`serialize_for_attach`). 그러지 않으면 claude 가 도는 창을 다녀왔을 때
    // 새 xterm 이 일반 버퍼라 휠이 claude 로 가지 않는다.
    {
        let terms = state.terminals.lock();
        if let Some(slot) = terms.get(&pane_id) {
            if slot.pty.is_alive() {
                *slot.sink.lock() = Some(on_data);
                // 다시 보고 있으니 그사이 울린 벨은 확인한 셈이다.
                slot.meta.lock().attention = false;
                let mut core = slot.core.lock();
                core.resize(cols as usize, rows as usize);
                let restored = core.serialize_for_attach(SCROLLBACK_LINES);
                drop(core);
                let _ = slot.pty.resize(cols, rows);
                return Ok(SpawnResult {
                    restored,
                    banner: String::new(),
                    attached: true,
                    resumed: None,
                    held: false,
                });
            }
        }
    }

    // 2) 죽은 슬롯이 남아 있으면 치우고 새로 띄운다.
    state.kill_pane(&pane_id);

    let config_dir = state.config_dir.clone();
    let elevation = state.elevation.lock().clone();
    let profiles = state.profiles.lock().clone();

    let (spec, start, restored, restore_ai, cwd_fell_back, expects_marker, elevator) = {
        let mut snap = state.snapshot.lock();
        let backend = snap.defaults.elevation_backend;
        let session = snap
            .session_mut(&session_id)
            .ok_or_else(|| "세션을 찾을 수 없습니다".to_string())?;

        // 스크롤백이 남아 있다는 것은 지난번 스냅샷에서 되살아나는 중이라는 뜻이다.
        let pane = session.pane(&pane_id).cloned();
        let restoring = pane.as_ref().is_some_and(|p| p.scrollback.is_some());
        let launch = match &pane {
            Some(p) => session.launch_of(p),
            None => session.default_launch(),
        };

        // 관리자 창은 사용자가 지금 연 것이 아니면 띄우지 않는다 — 화면이 버튼으로 다시 묻는다.
        // 스크롤백은 비우지 않는다: 버튼을 눌러 띄울 때 그때 이어 붙인다.
        if should_hold(&launch, elevation.app_elevated, elevate.unwrap_or(false)) {
            let restored = pane.and_then(|p| p.scrollback).unwrap_or_default();
            return Ok(SpawnResult {
                banner: held_banner(&launch),
                restored,
                attached: false,
                resumed: None,
                held: true,
            });
        }
        let elevator = if launch.elevated {
            match elevation.plan(backend)? {
                Plan::Direct => None,
                Plan::Wrap(e) => Some(e),
            }
        } else {
            None
        };

        let (cwd, cwd_fell_back) = resolve_cwd(session, pane.as_ref());
        let init = if shellinit::is_disabled(&session.env) {
            None
        } else {
            shellinit::for_shell(&config_dir, launch.shell)
        };
        // 셸 통합을 넣었으면 프롬프트마다 마커가 온다 — 첫 줄을 보낼 때를 그것으로 정한다.
        let expects_marker = init.is_some();
        let program = crate::profiles::program_for(&profiles, &launch);
        let mut spec = shell_spec(
            session,
            &launch,
            program.as_deref(),
            &cwd,
            restoring,
            init,
            cols,
            rows,
        )?;
        if let Some(e) = &elevator {
            spec = elevation::wrap(spec, e);
        }
        let start = session.start.trim().to_string();

        // 스크롤백과 AI 표시는 한 번 쓰면 비운다 —
        // 복원 도중 셸이 죽어 다시 열려도 이어붙이기가 두 번 나가지 않는다.
        let mut pane_mut = session.pane_mut(&pane_id);
        let restored = pane_mut
            .as_deref_mut()
            .and_then(|p| p.scrollback.take())
            .unwrap_or_default();
        let restore_ai = pane_mut.and_then(|p| p.ai.take());
        (spec, start, restored, restore_ai, cwd_fell_back, expects_marker, elevator)
    };

    let core = Arc::new(Mutex::new(TermCore::new(
        cols as usize,
        rows as usize,
        SCROLLBACK_LINES,
    )));

    // 복원 내용도 코어에 먼저 먹여 둬야 다음 flush 에서 이어진다.
    if !restored.is_empty() {
        core.lock().feed(restored.as_bytes());
    }

    let sink: DataSink = Arc::new(Mutex::new(Some(on_data)));
    let meta: ShellMetaRef = Arc::new(Mutex::new(ShellMeta::default()));
    let sink_for_read = sink.clone();
    let core_for_read = core.clone();
    let meta_for_read = meta.clone();
    let read_app = app.clone();
    let read_pane = pane_id.clone();
    let on_exit_app = app.clone();
    let on_exit_pane = pane_id.clone();
    let meta_for_exit = meta.clone();
    let tool_for_exit: Option<Tool> = elevator.as_ref().map(|e| e.tool);

    let pty = PtyHandle::spawn(
        spec,
        move |chunk| {
            // 1) authoritative 버퍼 갱신 + 셸 통합 마커 · 벨 수집
            let (events, bell) = {
                let mut core = core_for_read.lock();
                core.feed(chunk);
                (core.take_shell_events(), core.take_bell())
            };
            let update = if events.is_empty() {
                ShellUpdate::default()
            } else {
                apply_shell_events(&meta_for_read, &events)
            };
            // 폴더는 화면이 붙어 있지 않아도 알린다 — 다른 세션의 창 제목줄도 돌아왔을 때 맞아야 한다.
            if let Some(cwd) = update.cwd {
                let _ = read_app.emit(
                    "pty://cwd",
                    CwdEvent {
                        pane_id: read_pane.clone(),
                        cwd,
                    },
                );
            }
            // 2) 렌더용 raw 바이트를 웹뷰로 (붙어 있는 xterm 이 있을 때만)
            let attached = match sink_for_read.lock().as_ref() {
                Some(channel) => {
                    let _ = channel.send(Response::new(chunk.to_vec()));
                    true
                }
                None => false,
            };
            // 3) 아무도 보고 있지 않은 터미널이 불렀다 — 그 세션 탭에 알린다 (붙어 있으면 화면이 깜빡인다).
            if (bell || update.notify) && !attached && raise_attention(&meta_for_read) {
                let _ = read_app.emit(
                    "pty://bell",
                    BellEvent {
                        pane_id: read_pane.clone(),
                    },
                );
            }
        },
        move |code| {
            // 셸이 끝나면 그 창에 대해 우리가 아는 것도 더 이상 유효하지 않다.
            meta_for_exit.lock().integration = false;
            let reason = tool_for_exit
                .filter(|t| elevation::is_cancelled(*t, code))
                .map(|_| "elevationCancelled");
            let _ = on_exit_app.emit(
                "pty://exit",
                ExitEvent {
                    pane_id: on_exit_pane,
                    code,
                    reason,
                },
            );
        },
    )
    .map_err(|e| e.to_string())?;
    let pty = Arc::new(pty);

    // 시작 명령과 AI 이어붙이기를 순서대로 흘려보낸다.
    // 첫 줄은 첫 프롬프트 마커를 기다린 뒤(마커가 없는 셸은 400ms), 다음 줄은 프롬프트가 한 번
    // 더 돌아오기를 기다렸다 보낸다.
    let mut boot: Vec<String> = Vec::new();
    if !start.is_empty() {
        boot.push(start);
    }
    if let Some(kind) = restore_ai {
        boot.push(kind.resume_command().to_string());
    }
    if !boot.is_empty() {
        let pty_for_boot = pty.clone();
        let meta_for_boot = meta.clone();
        std::thread::spawn(move || {
            if expects_marker {
                wait_for_first_prompt(&meta_for_boot, FIRST_PROMPT_DEADLINE);
            } else {
                std::thread::sleep(NO_MARKER_DELAY);
            }
            for (i, line) in boot.iter().enumerate() {
                if i > 0 {
                    wait_for_prompt(&meta_for_boot, Duration::from_secs(3));
                }
                let _ = pty_for_boot.write(format!("{line}\r").as_bytes());
            }
        });
    }

    state.terminals.lock().insert(
        pane_id.clone(),
        TerminalSlot {
            session_id: session_id.clone(),
            pty,
            core,
            sink,
            meta,
        },
    );

    {
        let mut snap = state.snapshot.lock();
        if let Some(pane) = snap
            .session_mut(&session_id)
            .and_then(|s| s.pane_mut(&pane_id))
        {
            pane.kind = PaneKind::Term;
            pane.alive = true;
        }
    }

    let banner = if restored.is_empty() {
        String::new()
    } else {
        // 우리가 대신 쳐 준 것과 물러선 것을 함께 알린다 — 그래야 오류가 떠도 뜬금없지 않다.
        let ai_note = restore_ai
            .map(|k| format!(" · {} 재실행", k.resume_command()))
            .unwrap_or_default();
        let cwd_note = if cwd_fell_back {
            " · 이전 폴더가 없어 세션 기본 폴더로 시작"
        } else {
            ""
        };
        format!(
            "\u{1b}[32m세션 복원 완료 (스크롤백 {} 라인){ai_note}{cwd_note}\u{1b}[0m\r\n",
            restored.lines().count()
        )
    };

    Ok(SpawnResult {
        restored,
        banner,
        attached: false,
        resumed: restore_ai,
        held: false,
    })
}

/// 띄우지 않고 기다리는 관리자 창의 머리글.
fn held_banner(launch: &Launch) -> String {
    format!(
        "\r\n\u{1b}[33m관리자 창 · {} — 앱을 다시 켜면 관리자 셸은 저절로 띄우지 않습니다\u{1b}[0m\r\n",
        launch.label()
    )
}

/// xterm 이 사라질 때(세션 전환 등) 출력 채널만 떼어 놓는다. 셸은 계속 돈다.
#[tauri::command]
pub fn pty_detach(state: State<'_, AppState>, pane_id: String) {
    if let Some(slot) = state.terminals.lock().get(&pane_id) {
        *slot.sink.lock() = None;
    }
}

#[tauri::command]
pub fn pty_write(state: State<'_, AppState>, pane_id: String, data: String) -> Result<(), String> {
    let terms = state.terminals.lock();
    let slot = terms
        .get(&pane_id)
        .ok_or_else(|| "터미널이 열려 있지 않습니다".to_string())?;
    slot.pty.write(data.as_bytes()).map_err(|e| e.to_string())
}

/// 스크롤백을 버린다 (윈도우 터미널의 "버퍼 지우기").
///
/// **Rust 쪽 버퍼도 함께 비워야 한다.** 화면의 xterm 만 비우면 스냅샷은 여전히 옛 줄을 들고
/// 있어서, 세션을 다녀오거나 앱을 다시 켜면 방금 버린 것이 되살아난다 — `pty_open` 이
/// 재연결할 때 `serialize_scrollback` 을 다시 써 주기 때문이다.
///
/// 프론트엔드도 **같은 시퀀스**를 xterm 에 먹인다(`CLEAR_BUFFER_SEQ`). 그래야 두 버퍼가
/// 같은 상태로 남는다: `CUP`(커서를 맨 위로) · `ED 2`(화면) · `ED 3`(저장된 줄).
///
/// 대체 화면에서는 거부한다. 거기에는 버릴 히스토리가 없고(`ED 3` 는 그냥 아무 일도 하지
/// 않는다), `ED 2` 가 그 프로그램이 그려 둔 화면만 지워 버린다. 프론트엔드도 같은 판정을 하지만
/// 두 버퍼의 모드가 어긋난 순간이 있을 수 있으므로 여기서도 한 번 더 본다.
#[tauri::command]
pub fn pty_clear(state: State<'_, AppState>, pane_id: String) -> Result<(), String> {
    let terms = state.terminals.lock();
    let slot = terms
        .get(&pane_id)
        .ok_or_else(|| "터미널이 열려 있지 않습니다".to_string())?;
    let mut core = slot.core.lock();
    if core.on_alternate_screen() {
        return Err("전체화면 프로그램이 도는 동안에는 버퍼를 비울 수 없습니다".into());
    }
    core.feed(CLEAR_BUFFER_SEQ);
    Ok(())
}

#[tauri::command]
pub fn pty_resize(
    state: State<'_, AppState>,
    pane_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let terms = state.terminals.lock();
    let slot = terms
        .get(&pane_id)
        .ok_or_else(|| "터미널이 열려 있지 않습니다".to_string())?;
    slot.core.lock().resize(cols as usize, rows as usize);
    slot.pty.resize(cols, rows).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rterm_core::{EnvVar, Session};

    fn session(cwd: &str) -> Session {
        Session::new("테스트", cwd, 0)
    }

    fn term_pane(cwd: Option<&str>) -> Pane {
        let mut p = Pane::empty(1, 1, 1, 1);
        p.kind = PaneKind::Term;
        p.cwd = cwd.map(str::to_string);
        p
    }

    #[test]
    fn resolve_cwd_prefers_the_folder_the_pane_remembers() {
        let tmp = std::env::temp_dir();
        let dir = tmp.to_string_lossy().to_string();
        let s = session("/definitely/not/here");
        let (cwd, fell_back) = resolve_cwd(&s, Some(&term_pane(Some(&dir))));
        assert_eq!(cwd, dir);
        assert!(!fell_back);
    }

    #[test]
    fn resolve_cwd_falls_back_when_the_remembered_folder_is_gone() {
        // 워크트리를 지웠다거나 드라이브가 빠진 경우. 세션 기본 폴더로 물러서고 그 사실을 알린다.
        let s = session("/tmp");
        let (cwd, fell_back) = resolve_cwd(&s, Some(&term_pane(Some("/definitely/not/here"))));
        assert_eq!(cwd, "/tmp");
        assert!(fell_back, "물러섰다는 것을 배너로 알려야 한다");
    }

    #[test]
    fn resolve_cwd_uses_the_session_folder_for_a_fresh_pane() {
        let s = session("/tmp");
        let (cwd, fell_back) = resolve_cwd(&s, Some(&term_pane(None)));
        assert_eq!(cwd, "/tmp");
        assert!(!fell_back);
        let (cwd, _) = resolve_cwd(&s, None);
        assert_eq!(cwd, "/tmp");
    }

    #[test]
    fn shell_integration_env_is_carried_into_the_spawn() {
        let s = session("/tmp");
        let init = shellinit::for_shell(std::path::Path::new("/tmp/rterm"), Shell::Wsl);
        let spec = shell_spec(&s, &s.default_launch(), None, "/tmp", false, init, 80, 24).expect("spec");
        assert!(
            spec.env.iter().any(|(k, _)| k == "PROMPT_COMMAND"),
            "셸이 폴더를 알리게 하는 환경변수가 실려야 한다: {:?}",
            spec.env
        );
        assert_eq!(spec.cwd.as_deref(), Some("/tmp"));
    }

    #[test]
    fn a_user_env_var_beats_the_shell_integration_one() {
        // 설정 화면에서 직접 PROMPT_COMMAND 를 지정했다면 그쪽이 이겨야 한다.
        let mut s = session("/tmp");
        s.env = vec![EnvVar {
            k: "PROMPT_COMMAND".into(),
            v: "내 것".into(),
        }];
        let init = shellinit::for_shell(std::path::Path::new("/tmp/rterm"), Shell::Wsl);
        let spec = shell_spec(&s, &s.default_launch(), None, "/tmp", false, init, 80, 24).expect("spec");
        let last = spec
            .env
            .iter()
            .filter(|(k, _)| k == "PROMPT_COMMAND")
            .last()
            .expect("있어야 한다");
        assert_eq!(last.1, "내 것", "나중에 얹힌 값이 이긴다");
    }

    #[test]
    fn ssh_without_a_host_is_rejected_before_spawning() {
        let mut s = session("/tmp");
        s.shell = Shell::Ssh;
        assert!(shell_spec(&s, &s.default_launch(), None, "/tmp", false, None, 80, 24).is_err());
    }

    #[test]
    fn an_elevated_pane_is_held_unless_the_user_just_opened_it() {
        let admin = Launch {
            elevated: true,
            ..Launch::new(Shell::Pwsh)
        };
        assert!(should_hold(&admin, false, false), "다시 켤 때는 UAC 를 저절로 띄우지 않는다");
        assert!(!should_hold(&admin, false, true), "방금 사용자가 연 창은 띄운다");
        assert!(!should_hold(&admin, true, false), "앱이 이미 관리자면 UAC 가 없다");
        assert!(!should_hold(&Launch::new(Shell::Pwsh), false, false), "사용자 창은 늘 띄운다");
    }

    #[test]
    fn the_pane_launch_picks_the_shell_not_the_session() {
        // 같은 세션 안에서도 창마다 다른 셸이 뜬다.
        let mut s = session("/tmp");
        s.shell = Shell::Cmd;
        let spec = shell_spec(&s, &Launch::new(Shell::Wsl), None, "/tmp", false, None, 80, 24)
            .expect("spec");
        if cfg!(windows) {
            assert!(spec.program.ends_with("wsl.exe"), "{}", spec.program);
        } else {
            assert_eq!(spec.program, "/bin/bash");
        }
    }

    #[test]
    fn a_detected_program_is_used_as_is() {
        let s = session("/tmp");
        let spec = shell_spec(
            &s,
            &Launch::new(Shell::Ssh),
            Some("/opt/ssh"),
            "/tmp",
            false,
            None,
            80,
            24,
        );
        // ssh 는 호스트가 없으면 띄우지 않는다 — 프로그램 경로와 상관없이.
        assert!(spec.is_err());
    }

    #[test]
    fn git_bash_stays_in_the_folder_it_was_opened_in() {
        // 로그인 셸은 HOME 으로 `cd` 한다 — CHERE_INVOKING 이 있어야 지금 폴더에 머문다.
        let s = session("/tmp");
        let spec = shell_spec(
            &s,
            &Launch::new(Shell::Gitbash),
            Some(r"C:\Program Files\Git\bin\bash.exe"),
            "/tmp",
            false,
            None,
            80,
            24,
        )
        .expect("spec");
        assert!(spec.env.iter().any(|(k, v)| k == "CHERE_INVOKING" && v == "1"));
        if cfg!(windows) {
            assert_eq!(spec.args, ["--login", "-i"]);
        }
    }

    #[test]
    fn the_powershell_prelude_quotes_every_value() {
        let p = powershell_prelude(
            &[("NAME".into(), "it's; rm -r".into())],
            Some(r"C:\work\o'brien"),
        );
        assert_eq!(
            p,
            "[Environment]::SetEnvironmentVariable('NAME', 'it''s; rm -r'); \
             Set-Location -LiteralPath 'C:\\work\\o''brien'; "
        );
    }

    #[test]
    fn the_prelude_goes_in_front_of_the_shell_integration_command() {
        let init = vec![
            "-NoLogo".to_string(),
            "-NoExit".into(),
            "-Command".into(),
            ". 'C:\\rterm-init.ps1'".into(),
        ];
        let args = powershell_args(&init, "Set-Location -LiteralPath 'C:\\x'; ");
        assert_eq!(args[3], "Set-Location -LiteralPath 'C:\\x'; . 'C:\\rterm-init.ps1'");
        // 셸 통합을 껐어도 앞말은 실린다.
        let args = powershell_args(&[], "Set-Location -LiteralPath 'C:\\x'; ");
        assert_eq!(args, ["-NoLogo", "-NoExit", "-Command", "Set-Location -LiteralPath 'C:\\x'"]);
        // 앞말이 없으면 예전 그대로.
        assert_eq!(powershell_args(&[], ""), ["-NoLogo"]);
        assert_eq!(powershell_args(&init, ""), init);
    }

    #[test]
    fn shell_events_update_the_slot_meta() {
        let meta: ShellMetaRef = Arc::new(Mutex::new(ShellMeta::default()));
        assert!(!meta.lock().integration);

        apply_shell_events(
            &meta,
            &[rterm_term::ShellEvent::Cwd("/tmp/work".into())],
        );
        let m = meta.lock();
        assert!(m.integration, "마커를 봤으면 통합이 켜진다");
        assert_eq!(m.cwd.as_deref(), Some("/tmp/work"));
        assert_eq!(m.prompt_seq, 1, "프롬프트가 한 번 돌았다");
    }

    #[test]
    fn only_a_changed_folder_is_reported_to_the_screen() {
        // 셸은 프롬프트마다 같은 폴더를 다시 알린다. 매번 화면에 보내면 이벤트가 쏟아진다.
        let meta: ShellMetaRef = Arc::new(Mutex::new(ShellMeta::default()));
        let cwd = |p: &str| rterm_term::ShellEvent::Cwd(p.into());

        assert_eq!(apply_shell_events(&meta, &[cwd("/a")]).cwd.as_deref(), Some("/a"));
        assert_eq!(apply_shell_events(&meta, &[cwd("/a")]).cwd, None, "그대로면 알리지 않는다");
        assert_eq!(meta.lock().prompt_seq, 2, "그래도 프롬프트는 센다");
        assert_eq!(
            apply_shell_events(&meta, &[cwd("/b"), cwd("/c")]).cwd.as_deref(),
            Some("/c"),
            "한 덩어리에 여럿이면 마지막 폴더"
        );
        let notify = apply_shell_events(&meta, &[rterm_term::ShellEvent::Notify]);
        assert!(notify.notify);
        assert_eq!(notify.cwd, None);
    }

    #[test]
    fn attention_is_raised_once_until_the_screen_comes_back() {
        let meta: ShellMetaRef = Arc::new(Mutex::new(ShellMeta::default()));
        assert!(raise_attention(&meta), "처음 울리면 알린다");
        assert!(!raise_attention(&meta), "확인하기 전에는 다시 알리지 않는다");
        meta.lock().attention = false; // 다시 붙었다 (`pty_open` 의 재연결 경로)
        assert!(raise_attention(&meta));
    }

    fn core_with_scrollback() -> TermCore {
        let mut core = TermCore::new(20, 3, 100);
        for i in 0..30 {
            core.feed(format!("line {i}\r\n").as_bytes());
        }
        core
    }

    #[test]
    fn the_clear_sequence_really_drops_the_rust_scrollback() {
        // `pty_clear` 가 코어에 먹이는 시퀀스가 실제로 통하는지 — 통하지 않으면 화면만 비워지고
        // 다음 재연결에서 옛 줄이 되살아난다.
        let mut core = core_with_scrollback();
        assert!(
            core.serialize_scrollback(SCROLLBACK_LINES).contains("line 0"),
            "먼저 스크롤백에 쌓여 있어야 한다"
        );

        core.feed(CLEAR_BUFFER_SEQ);

        let after = core.serialize_scrollback(SCROLLBACK_LINES);
        assert!(!after.contains("line 0"), "저장된 줄이 남아 있다: {after:?}");
        assert!(!after.contains("line 29"), "화면도 비워져야 한다: {after:?}");
    }

    #[test]
    fn the_clear_sequence_is_useless_on_the_alternate_screen() {
        // 그래서 `pty_clear` 가 거기서는 거부한다. 대체 화면에는 버릴 히스토리가 없고,
        // `ED 2` 는 그 프로그램이 그려 둔 화면만 지워 버린다 (프로그램은 그것을 모른다).
        let mut core = core_with_scrollback();
        core.feed(b"\x1b[?1049h");
        assert!(core.on_alternate_screen());

        core.feed(CLEAR_BUFFER_SEQ);
        core.feed(b"\x1b[?1049l");

        let after = core.serialize_scrollback(SCROLLBACK_LINES);
        assert!(
            after.contains("line 0"),
            "일반 화면의 스크롤백은 그대로 남는다 — 지운 척하면 안 된다: {after:?}"
        );
    }

    #[test]
    fn the_first_prompt_releases_the_boot_line_at_once() {
        // 셸이 이미 프롬프트를 그렸으면(마커를 봤으면) 기다리지 않는다.
        let meta: ShellMetaRef = Arc::new(Mutex::new(ShellMeta::default()));
        apply_shell_events(&meta, &[rterm_term::ShellEvent::Cwd("/tmp".into())]);
        let start = std::time::Instant::now();
        wait_for_first_prompt(&meta, Duration::from_secs(5));
        assert!(start.elapsed() < Duration::from_millis(500));
    }

    #[test]
    fn the_first_prompt_wait_gives_up_without_a_marker() {
        // 마커를 지우는 프롬프트(oh-my-posh 등)여도 부트 스레드가 영원히 붙잡혀 있으면 안 된다.
        let meta: ShellMetaRef = Arc::new(Mutex::new(ShellMeta::default()));
        let start = std::time::Instant::now();
        wait_for_first_prompt(&meta, Duration::from_millis(150));
        assert!(start.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn the_first_prompt_wait_notices_a_marker_that_arrives_later() {
        let meta: ShellMetaRef = Arc::new(Mutex::new(ShellMeta::default()));
        let late = meta.clone();
        let feeder = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(120));
            apply_shell_events(&late, &[rterm_term::ShellEvent::Cwd("/tmp".into())]);
        });
        let start = std::time::Instant::now();
        wait_for_first_prompt(&meta, Duration::from_secs(5));
        let waited = start.elapsed();
        feeder.join().unwrap();
        assert!(waited >= Duration::from_millis(100), "마커 전에는 보내지 않는다: {waited:?}");
        assert!(waited < Duration::from_secs(2), "마커가 오면 곧바로 풀린다: {waited:?}");
    }

    #[test]
    fn wait_for_prompt_gives_up_instead_of_hanging() {
        // 셸 통합이 없는 환경(ssh 등)에서도 부트 스레드가 영원히 붙잡혀 있으면 안 된다.
        let meta: ShellMetaRef = Arc::new(Mutex::new(ShellMeta::default()));
        let start = std::time::Instant::now();
        wait_for_prompt(&meta, Duration::from_millis(150));
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
