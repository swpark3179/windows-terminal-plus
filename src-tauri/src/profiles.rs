//! 이 PC 에 깔린 터미널(셸) 찾기.
//!
//! 새 세션 · "터미널 열기" · 설정에서 고를 목록이다. 앱이 뜰 때 한 번 훑어 `AppState` 에 두고,
//! 설정의 `다시 찾기` 로만 다시 훑는다. **프로세스는 띄우지 않는다** — `wsl -l` 은 WSL 가상머신을
//! 깨우고 수 초가 걸릴 수 있어서, 배포판 목록은 레지스트리에서 읽는다.
//!
//! 무엇을 찾았는지(`Probe`)와 그것을 목록으로 엮는 일(`build`)을 떼어 두어, 엮는 규칙은 윈도우가
//! 아니어도 표로 검증한다.

use rterm_core::{Launch, Shell};
use serde::Serialize;

/// 고를 수 있는 터미널 하나.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    /// 목록의 키 (`pwsh`, `wsl:Ubuntu`).
    pub id: String,
    /// 이것을 고르면 띄울 것. 권한은 늘 사용자 — 관리자는 따로 고른다.
    pub launch: Launch,
    /// 목록에 보이는 이름.
    pub label: String,
    /// 실제로 띄울 실행 파일.
    pub program: String,
    /// WSL 의 기본 배포판인가.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub default_distro: bool,
}

/// 훑어서 찾은 것. 못 찾았으면 `None` · 빈 목록.
#[derive(Debug, Default, Clone)]
pub struct Probe {
    pub pwsh: Option<String>,
    pub powershell: Option<String>,
    pub cmd: Option<String>,
    pub wsl: Option<String>,
    /// 등록된 WSL 배포판 이름 — 레지스트리 순서 그대로.
    pub distros: Vec<String>,
    pub default_distro: Option<String>,
    pub git_bash: Option<String>,
    pub ssh: Option<String>,
}

/// 목록에 올리지 않는 배포판 — Docker Desktop 이 제 몫으로 만드는 것들 (윈도우 터미널도 숨긴다).
fn is_hidden_distro(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("docker-desktop") || lower.starts_with("rancher-desktop")
}

fn profile(shell: Shell, distro: Option<&str>, label: &str, program: &str) -> ProfileInfo {
    let launch = Launch {
        shell,
        distro: distro.map(str::to_string),
        elevated: false,
    };
    let id = match distro {
        Some(d) => format!("{}:{d}", shell.label()),
        None => shell.label().to_string(),
    };
    ProfileInfo {
        id,
        launch,
        label: label.to_string(),
        program: program.to_string(),
        default_distro: false,
    }
}

/// 찾은 것을 고를 목록으로 엮는다. 순서는 윈도우 터미널과 비슷하게 — PowerShell · cmd · WSL · Git Bash · SSH.
///
/// WSL 은 배포판마다 한 줄이고 기본 배포판이 맨 앞이다. `wsl.exe` 는 WSL 을 깔지 않은 PC 에도 있어서
/// 배포판이 하나도 없으면 목록에 올리지 않는다.
pub fn build(p: &Probe) -> Vec<ProfileInfo> {
    let mut out = Vec::new();
    if let Some(prog) = &p.pwsh {
        out.push(profile(Shell::Pwsh, None, "PowerShell 7", prog));
    }
    if let Some(prog) = &p.powershell {
        out.push(profile(Shell::Powershell, None, "Windows PowerShell", prog));
    }
    if let Some(prog) = &p.cmd {
        out.push(profile(Shell::Cmd, None, "명령 프롬프트", prog));
    }
    if let Some(prog) = &p.wsl {
        let mut seen: Vec<String> = Vec::new();
        let mut distros: Vec<&String> = p
            .distros
            .iter()
            .filter(|d| !d.trim().is_empty() && !is_hidden_distro(d))
            .filter(|d| {
                let key = d.to_ascii_lowercase();
                if seen.contains(&key) {
                    false
                } else {
                    seen.push(key);
                    true
                }
            })
            .collect();
        let default = p.default_distro.as_deref().map(str::to_ascii_lowercase);
        // 기본 배포판을 맨 앞으로 — 나머지는 등록 순서 그대로.
        distros.sort_by_key(|d| Some(d.to_ascii_lowercase()) != default);
        for d in distros {
            let mut info = profile(Shell::Wsl, Some(d), &format!("{d} · WSL"), prog);
            info.default_distro = Some(d.to_ascii_lowercase()) == default;
            out.push(info);
        }
    }
    if let Some(prog) = &p.git_bash {
        out.push(profile(Shell::Gitbash, None, "Git Bash", prog));
    }
    out.push(profile(
        Shell::Ssh,
        None,
        "SSH 원격",
        p.ssh.as_deref().unwrap_or("ssh"),
    ));
    out
}

/// `%ProgramFiles%\PowerShell` 아래 폴더 이름 중 고를 것 — 정식판(숫자만)을 preview 보다,
/// 높은 판을 낮은 판보다 앞에 둔다.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn pick_pwsh_dir(names: &[String]) -> Option<String> {
    let major = |n: &str| -> u32 {
        n.chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse()
            .unwrap_or(0)
    };
    names
        .iter()
        .filter(|n| major(n) > 0)
        .max_by_key(|n| (!n.to_ascii_lowercase().contains("preview"), major(n)))
        .cloned()
}

/// 이 셸의 실행 파일. 목록에 없으면 `None` — 띄우는 쪽이 평범한 이름으로 물러선다.
pub fn program_for(profiles: &[ProfileInfo], launch: &Launch) -> Option<String> {
    profiles
        .iter()
        .find(|p| p.launch.shell == launch.shell)
        .map(|p| p.program.clone())
}

/// 지금 PC 를 훑는다.
pub fn detect() -> Vec<ProfileInfo> {
    build(&probe())
}

#[cfg(not(windows))]
fn probe() -> Probe {
    // 개발·테스트용 갈래 — `commands::pty::shell_spec` 의 비윈도우 매핑과 맞춘다.
    let which = |name: &str| sys::find_in_path(name);
    Probe {
        pwsh: which("pwsh"),
        cmd: Some("/bin/sh".into()),
        ssh: which("ssh"),
        ..Probe::default()
    }
}

#[cfg(windows)]
fn probe() -> Probe {
    use std::path::{Path, PathBuf};

    let env_dir = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let system_root = env_dir("SystemRoot").unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let system32 = system_root.join("System32");
    let existing = |p: PathBuf| sys::is_file_like(&p).then(|| p.to_string_lossy().to_string());

    let pwsh = sys::find_in_path("pwsh.exe")
        .or_else(|| {
            let base = env_dir("ProgramFiles")?.join("PowerShell");
            let names: Vec<String> = std::fs::read_dir(&base)
                .ok()?
                .filter_map(|e| e.ok())
                .filter(|e| e.path().join("pwsh.exe").is_file())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect();
            let dir = pick_pwsh_dir(&names)?;
            existing(base.join(dir).join("pwsh.exe"))
        })
        .or_else(|| {
            existing(env_dir("LOCALAPPDATA")?.join(r"Microsoft\WindowsApps\pwsh.exe"))
        });

    let (distros, default_distro) = sys::wsl_distros();
    let git_bash = sys::git_install_path()
        .map(|dir| Path::new(&dir).join(r"bin\bash.exe"))
        .and_then(existing)
        .or_else(|| existing(env_dir("ProgramFiles")?.join(r"Git\bin\bash.exe")));

    Probe {
        pwsh,
        powershell: existing(system32.join(r"WindowsPowerShell\v1.0\powershell.exe")),
        cmd: existing(system32.join("cmd.exe")),
        wsl: existing(system32.join("wsl.exe")),
        distros,
        default_distro,
        git_bash,
        ssh: existing(system32.join(r"OpenSSH\ssh.exe")).or_else(|| sys::find_in_path("ssh.exe")),
    }
}

/// 파일 · PATH · 레지스트리 조사 — `elevation` 도 함께 쓴다.
pub mod sys {
    use std::path::Path;

    /// 파일이 있는가. 앱 실행 별칭(`WindowsApps\pwsh.exe`)은 리파스 포인트라 `is_file()` 이
    /// 따라가다 실패할 수 있어서, 링크 자체의 메타데이터로 본다.
    pub fn is_file_like(p: &Path) -> bool {
        match std::fs::symlink_metadata(p) {
            Ok(m) => !m.is_dir(),
            Err(_) => false,
        }
    }

    /// PATH 에서 실행 파일을 찾는다.
    pub fn find_in_path(name: &str) -> Option<String> {
        let paths = std::env::var_os("PATH")?;
        std::env::split_paths(&paths)
            .map(|dir| dir.join(name))
            .find(|p| is_file_like(p))
            .map(|p| p.to_string_lossy().to_string())
    }

    /// 등록된 WSL 배포판과 기본 배포판 이름.
    #[cfg(windows)]
    pub fn wsl_distros() -> (Vec<String>, Option<String>) {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let Ok(lxss) = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Lxss")
        else {
            return (Vec::new(), None);
        };
        let default_guid: Option<String> = lxss.get_value("DefaultDistribution").ok();
        let mut names = Vec::new();
        let mut default_name = None;
        for guid in lxss.enum_keys().filter_map(|k| k.ok()) {
            let Ok(key) = lxss.open_subkey(&guid) else {
                continue;
            };
            let Ok(name) = key.get_value::<String, _>("DistributionName") else {
                continue;
            };
            if default_guid
                .as_deref()
                .is_some_and(|d| d.eq_ignore_ascii_case(&guid))
            {
                default_name = Some(name.clone());
            }
            names.push(name);
        }
        (names, default_name)
    }

    /// Git for Windows 가 적어 둔 설치 폴더.
    #[cfg(windows)]
    pub fn git_install_path() -> Option<String> {
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        use winreg::RegKey;

        [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER]
            .into_iter()
            .find_map(|root| {
                RegKey::predef(root)
                    .open_subkey(r"SOFTWARE\GitForWindows")
                    .ok()?
                    .get_value::<String, _>("InstallPath")
                    .ok()
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_probe() -> Probe {
        Probe {
            pwsh: Some(r"C:\Program Files\PowerShell\7\pwsh.exe".into()),
            powershell: Some(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe".into()),
            cmd: Some(r"C:\Windows\System32\cmd.exe".into()),
            wsl: Some(r"C:\Windows\System32\wsl.exe".into()),
            distros: vec![
                "docker-desktop".into(),
                "Debian".into(),
                "Ubuntu-22.04".into(),
                "ubuntu-22.04".into(),
            ],
            default_distro: Some("Ubuntu-22.04".into()),
            git_bash: Some(r"C:\Program Files\Git\bin\bash.exe".into()),
            ssh: None,
        }
    }

    #[test]
    fn the_list_follows_the_windows_terminal_order() {
        let ids: Vec<String> = build(&full_probe()).into_iter().map(|p| p.id).collect();
        assert_eq!(
            ids,
            [
                "pwsh",
                "powershell",
                "cmd",
                "wsl:Ubuntu-22.04",
                "wsl:Debian",
                "bash",
                "ssh"
            ]
        );
    }

    #[test]
    fn the_default_distro_comes_first_and_is_marked() {
        let list = build(&full_probe());
        let wsl: Vec<&ProfileInfo> = list.iter().filter(|p| p.launch.shell == Shell::Wsl).collect();
        assert_eq!(wsl[0].launch.distro.as_deref(), Some("Ubuntu-22.04"));
        assert!(wsl[0].default_distro);
        assert!(!wsl[1].default_distro);
        assert_eq!(wsl[0].label, "Ubuntu-22.04 · WSL");
    }

    #[test]
    fn docker_distros_and_duplicates_are_hidden() {
        let list = build(&full_probe());
        assert!(list.iter().all(|p| !p.id.contains("docker")));
        assert_eq!(list.iter().filter(|p| p.id.eq_ignore_ascii_case("wsl:ubuntu-22.04")).count(), 1);
    }

    #[test]
    fn wsl_without_any_distro_is_not_listed() {
        // `wsl.exe` 는 WSL 을 깔지 않은 PC 에도 있다.
        let p = Probe {
            wsl: Some("wsl.exe".into()),
            ..Probe::default()
        };
        assert!(build(&p).iter().all(|i| i.launch.shell != Shell::Wsl));
    }

    #[test]
    fn ssh_is_always_offered() {
        let list = build(&Probe::default());
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].launch.shell, Shell::Ssh);
        assert_eq!(list[0].program, "ssh");
    }

    #[test]
    fn listed_launches_are_never_elevated() {
        assert!(build(&full_probe()).iter().all(|p| !p.launch.elevated));
    }

    #[test]
    fn the_stable_powershell_beats_preview_and_older_releases() {
        let names = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(pick_pwsh_dir(&names(&["7-preview", "7", "6"])).as_deref(), Some("7"));
        assert_eq!(pick_pwsh_dir(&names(&["6", "7"])).as_deref(), Some("7"));
        assert_eq!(pick_pwsh_dir(&names(&["7-preview"])).as_deref(), Some("7-preview"));
        assert_eq!(pick_pwsh_dir(&names(&["Modules"])), None);
    }

    #[test]
    fn the_program_is_looked_up_by_shell() {
        let list = build(&full_probe());
        assert_eq!(
            program_for(&list, &Launch::new(Shell::Gitbash)).as_deref(),
            Some(r"C:\Program Files\Git\bin\bash.exe")
        );
        assert_eq!(program_for(&build(&Probe::default()), &Launch::new(Shell::Pwsh)), None);
    }
}
