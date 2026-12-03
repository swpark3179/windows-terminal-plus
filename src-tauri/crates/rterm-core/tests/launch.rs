//! 터미널 종류 · 권한(`Launch`) 회귀 테스트.
//!
//! 창마다 셸과 권한을 따로 기억해야 한 세션 안에 관리자 창과 사용자 창이 섞일 수 있다.
//! 옛 스냅샷(이 필드들이 생기기 전)도 그대로 읽혀야 한다.

use rterm_core::{
    layout, split, Defaults, ElevationBackend, Launch, PaneKind, Session, Shell, Snapshot,
    SplitDir,
};

fn session() -> Session {
    Session::new("t", "C:/tmp", 0)
}

fn wsl(distro: &str) -> Launch {
    Launch {
        shell: Shell::Wsl,
        distro: Some(distro.into()),
        elevated: false,
    }
}

#[test]
fn a_terminal_remembers_the_shell_and_privilege_it_was_opened_with() {
    let mut s = session();
    let a = s.panes[0].id.clone();
    let admin = Launch {
        shell: Shell::Cmd,
        distro: None,
        elevated: true,
    };
    layout::open_terminal_with(&mut s, &a, None, &admin).unwrap();

    let pane = s.pane(&a).unwrap();
    assert_eq!(pane.kind, PaneKind::Term);
    assert_eq!(pane.launch.as_ref(), Some(&admin));
    assert_eq!(pane.title, "cmd · 관리자 터미널");
    assert_eq!(s.launch_of(pane), admin);
}

#[test]
fn admin_and_user_terminals_can_live_side_by_side_in_one_session() {
    let mut s = session();
    let a = s.panes[0].id.clone();
    let b = split(&mut s, &a, SplitDir::LeftRight).unwrap();
    let user = Launch::new(Shell::Pwsh);
    let admin = Launch {
        elevated: true,
        ..user.clone()
    };
    layout::open_terminal_with(&mut s, &a, None, &user).unwrap();
    layout::open_terminal_with(&mut s, &b, None, &admin).unwrap();

    assert!(!s.launch_of(s.pane(&a).unwrap()).elevated);
    assert!(s.launch_of(s.pane(&b).unwrap()).elevated);
}

#[test]
fn plain_open_terminal_uses_the_session_default() {
    let mut s = session();
    s.set_default_launch(wsl("Ubuntu-22.04"));
    let a = s.panes[0].id.clone();
    layout::open_terminal(&mut s, &a, None).unwrap();

    let pane = s.pane(&a).unwrap();
    assert_eq!(pane.launch.as_ref(), Some(&wsl("Ubuntu-22.04")));
    assert_eq!(pane.title, "Ubuntu-22.04 · 새 터미널", "배포판 이름이 제목에 들어간다");
}

#[test]
fn a_new_session_opens_its_first_terminal_with_the_session_default() {
    let mut s = session();
    s.set_default_launch(Launch {
        shell: Shell::Gitbash,
        distro: None,
        elevated: true,
    });
    layout::start_full_terminal(&mut s);
    let launch = s.panes[0].launch.clone().expect("적혀 있어야 한다");
    assert_eq!(launch.shell, Shell::Gitbash);
    assert!(launch.elevated);
}

#[test]
fn nonsense_combinations_are_normalized() {
    let l = Launch {
        shell: Shell::Ssh,
        distro: Some("Ubuntu".into()),
        elevated: true,
    }
    .normalized();
    assert_eq!(l, Launch::new(Shell::Ssh), "ssh 는 관리자도 배포판도 없다");

    let l = Launch {
        shell: Shell::Wsl,
        distro: Some("   ".into()),
        elevated: false,
    }
    .normalized();
    assert_eq!(l.distro, None, "빈 배포판 이름은 기본 배포판");

    let mut s = session();
    s.set_default_launch(Launch {
        shell: Shell::Cmd,
        distro: Some("Ubuntu".into()),
        elevated: false,
    });
    assert_eq!(s.distro, None, "WSL 이 아니면 배포판을 들고 있지 않는다");
}

#[test]
fn a_pane_from_an_old_snapshot_runs_the_session_shell_as_a_normal_user() {
    // 옛 스냅샷의 창에는 `launch` 가 없다. 그 창이 관리자였던 적은 없다.
    let mut s = session();
    s.set_default_launch(Launch {
        shell: Shell::Cmd,
        distro: None,
        elevated: true,
    });
    let a = s.panes[0].id.clone();
    s.pane_mut(&a).unwrap().kind = PaneKind::Term;
    assert_eq!(s.launch_of(s.pane(&a).unwrap()), Launch::new(Shell::Cmd));
}

#[test]
fn without_elevation_keeps_the_shell() {
    let l = Launch {
        elevated: true,
        ..wsl("Debian")
    };
    assert_eq!(l.without_elevation(), wsl("Debian"));
}

#[test]
fn new_shells_round_trip_through_json() {
    for (shell, name) in [
        (Shell::Pwsh, "pwsh"),
        (Shell::Powershell, "powershell"),
        (Shell::Cmd, "cmd"),
        (Shell::Wsl, "wsl"),
        (Shell::Gitbash, "gitbash"),
        (Shell::Ssh, "ssh"),
    ] {
        let json = serde_json::to_string(&shell).unwrap();
        assert_eq!(json, format!("\"{name}\""));
        assert_eq!(serde_json::from_str::<Shell>(&json).unwrap(), shell);
    }
}

#[test]
fn a_user_launch_is_saved_without_the_noise_fields() {
    let json = serde_json::to_string(&Launch::new(Shell::Pwsh)).unwrap();
    assert_eq!(json, r#"{"shell":"pwsh"}"#);
    let json = serde_json::to_string(&Launch {
        elevated: true,
        ..wsl("Ubuntu")
    })
    .unwrap();
    assert_eq!(json, r#"{"shell":"wsl","distro":"Ubuntu","elevated":true}"#);
}

#[test]
fn a_snapshot_written_before_launches_existed_still_loads() {
    // 이 필드들(`defaults` · 세션 `distro`/`elevated` · 창 `launch`)이 생기기 전의 모양.
    let old = r#"{
        "version": 1,
        "activeId": "ses_1",
        "tabsOpen": true,
        "sessions": [{
            "id": "ses_1", "name": "demo", "cwd": "C:/work", "shell": "cmd",
            "start": "", "sshHost": "", "color": 0, "env": [],
            "grid": {"cols": 1, "rows": 1},
            "panes": [{"id": "p1", "kind": "term", "title": "cmd · 새 터미널",
                       "r": 1, "c": 1, "rs": 1, "cs": 1, "zoom": 14}]
        }]
    }"#;
    let dir = std::env::temp_dir().join(format!("rterm-launch-old-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("snapshot.json");
    std::fs::write(&path, old).unwrap();

    let snap = Snapshot::load(&path).expect("옛 스냅샷도 읽혀야 한다");
    let _ = std::fs::remove_dir_all(&dir);

    assert_eq!(snap.defaults, Defaults::default());
    let s = &snap.sessions[0];
    assert_eq!(s.shell, Shell::Cmd);
    assert_eq!(s.distro, None);
    assert!(!s.elevated);
    assert_eq!(s.panes[0].launch, None);
    assert_eq!(s.launch_of(&s.panes[0]), Launch::new(Shell::Cmd));
}

#[test]
fn defaults_survive_a_save_load_cycle_and_seed_the_first_session() {
    let defaults = Defaults {
        launch: wsl("Ubuntu"),
        elevation_backend: ElevationBackend::Gsudo,
        elevation_ack: true,
    };
    let mut snap = Snapshot::seed_with("C:/work/demo", defaults.clone());
    assert_eq!(snap.sessions[0].default_launch(), wsl("Ubuntu"));
    assert_eq!(snap.sessions[0].panes[0].launch.as_ref(), Some(&wsl("Ubuntu")));

    let dir = std::env::temp_dir().join(format!("rterm-launch-rt-{}", std::process::id()));
    let path = Snapshot::path_in(&dir);
    snap.save(&path).unwrap();
    let loaded = Snapshot::load(&path).unwrap();
    let _ = std::fs::remove_dir_all(&dir);

    assert_eq!(loaded.defaults, defaults);
    assert_eq!(loaded.sessions[0].panes[0].launch.as_ref(), Some(&wsl("Ubuntu")));
}
