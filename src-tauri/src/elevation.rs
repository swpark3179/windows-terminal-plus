//! 관리자 권한 창 — 쓸 수 있는 도구를 찾고, 셸 명령을 그 도구로 감싼다.
//!
//! 권한이 낮은 프로세스(이 앱)는 자기 ConPTY 에 관리자 프로세스를 직접 붙일 수 없다. `runas` 로
//! 띄우면 새 콘솔 창이 뜬다. 그래서 **인라인 권한 상승 도구**를 거친다 — UAC 확인 뒤 관리자
//! 프로세스를 지금 콘솔(= 우리 ConPTY)에 붙여 주는 것들이다.
//!
//! | 도구 | 조건 |
//! | --- | --- |
//! | 윈도우 내장 `sudo` (Windows 11 24H2+) | 설정 › 시스템 › 고급 › sudo 사용이 **인라인** 이어야 한다. 기본값인 "새 창" 은 새 창을 띄우고, "입력 닫힘" 은 셸에 칠 수 없다 |
//! | gsudo | 깔려 있으면 된다 |
//!
//! **보안 비용.** 같은 사용자 권한으로 도는 다른 프로그램이 이 앱을 통해 관리자 셸에 입력을 흘려 넣을
//! 수 있다. 윈도우 터미널 팀이 한 창 안에서 권한 섞기를 거절한 이유이고, Microsoft 도 sudo 의 인라인
//! 모드에 같은 경고를 붙인다. 그래서 화면은 관리자 창을 처음 열 때 한 번 알리고, 앱을 다시 켤 때는
//! 관리자 창을 저절로 띄우지 않는다(`commands::pty::should_hold`).

use rterm_core::ElevationBackend;
use rterm_pty::SpawnSpec;
use serde::Serialize;

/// 윈도우 내장 sudo 의 상태. 레지스트리 `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Sudo` 의
/// `Enabled` 값 — 0 꺼짐 · 1 새 창 · 2 입력 닫힘 · 3 인라인.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))]
pub enum SudoMode {
    /// `sudo.exe` 가 없다 (24H2 이전).
    Missing,
    Disabled,
    NewWindow,
    DisableInput,
    Inline,
}

impl SudoMode {
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn from_registry(value: Option<u32>) -> Self {
        match value {
            Some(1) => SudoMode::NewWindow,
            Some(2) => SudoMode::DisableInput,
            Some(3) => SudoMode::Inline,
            _ => SudoMode::Disabled,
        }
    }
}

/// 관리자 창을 띄우는 도구.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Tool {
    Sudo,
    Gsudo,
}

/// 지금 PC 에서 관리자 창을 어떻게 띄울 수 있는지. 화면이 "관리자" 선택지를 켜고 끄는 근거다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevationInfo {
    /// 앱 자체가 관리자로 돌고 있는가 — 그러면 모든 창이 이미 관리자다.
    pub app_elevated: bool,
    pub sudo_mode: SudoMode,
    pub sudo_path: Option<String>,
    pub gsudo_path: Option<String>,
}

/// 셸을 감쌀 도구와 그 실행 파일.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Elevator {
    pub tool: Tool,
    pub program: String,
}

/// 감쌀 필요가 있는지에 대한 답.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Plan {
    /// 앱이 이미 관리자 — 그대로 띄우면 관리자다.
    Direct,
    Wrap(Elevator),
}

const SUDO_HOW: &str =
    "윈도우 설정 › 시스템 › 고급 › 'sudo 사용' 을 켜고 '인라인' 으로 두세요";
const GSUDO_HOW: &str = "gsudo 를 설치하세요 (winget install gerardog.gsudo)";

impl ElevationInfo {
    /// 고른 도구 설정(`backend`)으로 지금 관리자 창을 띄울 방법. 쓸 수 없으면 왜인지와 고치는 법.
    pub fn plan(&self, backend: ElevationBackend) -> Result<Plan, String> {
        if self.app_elevated {
            return Ok(Plan::Direct);
        }
        let sudo = || -> Result<Elevator, String> {
            match (self.sudo_mode, &self.sudo_path) {
                (SudoMode::Inline, Some(p)) => Ok(Elevator {
                    tool: Tool::Sudo,
                    program: p.clone(),
                }),
                (SudoMode::Missing, _) | (_, None) => Err(
                    "윈도우 sudo 가 없습니다 (Windows 11 24H2 이상)".to_string(),
                ),
                (SudoMode::Disabled, _) => Err(format!("윈도우 sudo 가 꺼져 있습니다 — {SUDO_HOW}")),
                (SudoMode::NewWindow, _) => Err(format!(
                    "윈도우 sudo 가 '새 창' 모드라 이 창 안에 띄울 수 없습니다 — {SUDO_HOW}"
                )),
                (SudoMode::DisableInput, _) => Err(format!(
                    "윈도우 sudo 가 '입력 닫힘' 모드라 셸에 칠 수 없습니다 — {SUDO_HOW}"
                )),
            }
        };
        let gsudo = || -> Result<Elevator, String> {
            self.gsudo_path
                .clone()
                .map(|program| Elevator {
                    tool: Tool::Gsudo,
                    program,
                })
                .ok_or_else(|| format!("gsudo 가 없습니다 — {GSUDO_HOW}"))
        };
        let elevator = match backend {
            ElevationBackend::Sudo => sudo()?,
            ElevationBackend::Gsudo => gsudo()?,
            ElevationBackend::Auto => sudo().or_else(|sudo_err| {
                gsudo().map_err(|_| {
                    format!("관리자 창을 띄울 도구가 없습니다 — {sudo_err} · 또는 {GSUDO_HOW}")
                })
            })?,
        };
        Ok(Plan::Wrap(elevator))
    }
}

/// 도구 설정 하나로 관리자 창을 띄울 수 있는가 — 화면이 🛡 를 켜고 끄고, 끌 때 까닭을 보여 준다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Availability {
    pub ok: bool,
    /// 쓸 도구. 앱이 이미 관리자라 감쌀 필요가 없거나, 쓸 수 없으면 `None`.
    pub tool: Option<Tool>,
    /// 쓸 수 없는 까닭과 고치는 법.
    pub reason: Option<String>,
}

/// 도구 설정마다의 판정. 판정 규칙은 [`ElevationInfo::plan`] 하나뿐이고, 화면은 이 결과를 그린다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backends {
    pub auto: Availability,
    pub sudo: Availability,
    pub gsudo: Availability,
}

/// 화면에 내려 보내는 모양 — 훑은 사실과 도구 설정마다의 판정.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevationView {
    #[serde(flatten)]
    pub info: ElevationInfo,
    pub backends: Backends,
}

impl ElevationInfo {
    pub fn availability(&self, backend: ElevationBackend) -> Availability {
        match self.plan(backend) {
            Ok(Plan::Direct) => Availability {
                ok: true,
                tool: None,
                reason: None,
            },
            Ok(Plan::Wrap(e)) => Availability {
                ok: true,
                tool: Some(e.tool),
                reason: None,
            },
            Err(reason) => Availability {
                ok: false,
                tool: None,
                reason: Some(reason),
            },
        }
    }

    pub fn view(&self) -> ElevationView {
        ElevationView {
            info: self.clone(),
            backends: Backends {
                auto: self.availability(ElevationBackend::Auto),
                sudo: self.availability(ElevationBackend::Sudo),
                gsudo: self.availability(ElevationBackend::Gsudo),
            },
        }
    }
}

/// 셸 명령을 권한 상승 도구로 감싼다: `sudo.exe <셸> <인자…>` · `gsudo.exe <셸> <인자…>`.
///
/// 작업 폴더 · 크기 · 환경변수는 도구 프로세스에 그대로 실린다. 도구가 관리자 프로세스에 무엇을
/// 넘기는지는 도구마다 다르므로, 셸 통합처럼 꼭 필요한 것은 환경변수가 아니라 셸 인자로 싣는다
/// (`commands::pty::shell_spec`).
pub fn wrap(spec: SpawnSpec, elevator: &Elevator) -> SpawnSpec {
    let mut args = Vec::with_capacity(spec.args.len() + 1);
    args.push(spec.program);
    args.extend(spec.args);
    SpawnSpec {
        program: elevator.program.clone(),
        args,
        ..spec
    }
}

/// 도구가 이 코드로 끝났으면 사용자가 UAC 확인을 취소한 것이다.
/// gsudo 는 권한 상승에 실패하면 999, 윈도우 sudo 는 `ERROR_CANCELLED`(1223).
pub fn is_cancelled(tool: Tool, code: u32) -> bool {
    match tool {
        Tool::Sudo => code == 1223,
        Tool::Gsudo => code == 999 || code == 1223,
    }
}

/// 지금 PC 를 훑는다.
pub fn detect() -> ElevationInfo {
    #[cfg(windows)]
    {
        let system32 = std::env::var_os("SystemRoot")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from(r"C:\Windows"))
            .join("System32");
        let sudo = system32.join("sudo.exe");
        let sudo_path = crate::profiles::sys::is_file_like(&sudo)
            .then(|| sudo.to_string_lossy().to_string());
        let sudo_mode = if sudo_path.is_some() {
            SudoMode::from_registry(win::sudo_enabled())
        } else {
            SudoMode::Missing
        };
        let gsudo_path = crate::profiles::sys::find_in_path("gsudo.exe").or_else(|| {
            let p = std::path::PathBuf::from(std::env::var_os("ProgramFiles")?)
                .join(r"gsudo\Current\gsudo.exe");
            crate::profiles::sys::is_file_like(&p).then(|| p.to_string_lossy().to_string())
        });
        ElevationInfo {
            app_elevated: win::is_elevated(),
            sudo_mode,
            sudo_path,
            gsudo_path,
        }
    }
    #[cfg(not(windows))]
    {
        ElevationInfo {
            app_elevated: false,
            sudo_mode: SudoMode::Missing,
            sudo_path: None,
            gsudo_path: crate::profiles::sys::find_in_path("gsudo"),
        }
    }
}

#[cfg(windows)]
mod win {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    /// 이 프로세스의 토큰이 관리자로 올라가 있는가.
    pub fn is_elevated() -> bool {
        // SAFETY: 우리 프로세스의 토큰을 읽기 전용으로 열고, 크기를 맞춘 구조체에 받은 뒤 닫는다.
        unsafe {
            let mut token: HANDLE = std::ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return false;
            }
            let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
            let mut len = 0u32;
            let ok = GetTokenInformation(
                token,
                TokenElevation,
                &mut elevation as *mut _ as *mut _,
                std::mem::size_of::<TOKEN_ELEVATION>() as u32,
                &mut len,
            );
            CloseHandle(token);
            ok != 0 && elevation.TokenIsElevated != 0
        }
    }

    /// 윈도우 sudo 설정 값 (없으면 `None` — 꺼진 것으로 본다).
    pub fn sudo_enabled() -> Option<u32> {
        use winreg::enums::HKEY_LOCAL_MACHINE;
        use winreg::RegKey;
        RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Sudo")
            .ok()?
            .get_value::<u32, _>("Enabled")
            .ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(sudo_mode: SudoMode, gsudo: bool) -> ElevationInfo {
        ElevationInfo {
            app_elevated: false,
            sudo_mode,
            sudo_path: (sudo_mode != SudoMode::Missing).then(|| r"C:\Windows\System32\sudo.exe".into()),
            gsudo_path: gsudo.then(|| r"C:\Program Files\gsudo\Current\gsudo.exe".into()),
        }
    }

    fn tool(plan: Result<Plan, String>) -> Option<Tool> {
        match plan {
            Ok(Plan::Wrap(e)) => Some(e.tool),
            _ => None,
        }
    }

    #[test]
    fn the_registry_value_maps_to_the_sudo_mode() {
        assert_eq!(SudoMode::from_registry(None), SudoMode::Disabled);
        assert_eq!(SudoMode::from_registry(Some(0)), SudoMode::Disabled);
        assert_eq!(SudoMode::from_registry(Some(1)), SudoMode::NewWindow);
        assert_eq!(SudoMode::from_registry(Some(2)), SudoMode::DisableInput);
        assert_eq!(SudoMode::from_registry(Some(3)), SudoMode::Inline);
    }

    #[test]
    fn auto_prefers_inline_sudo_then_gsudo() {
        assert_eq!(tool(info(SudoMode::Inline, true).plan(ElevationBackend::Auto)), Some(Tool::Sudo));
        assert_eq!(
            tool(info(SudoMode::NewWindow, true).plan(ElevationBackend::Auto)),
            Some(Tool::Gsudo),
            "새 창 모드의 sudo 는 이 창 안에 띄울 수 없다"
        );
        assert_eq!(tool(info(SudoMode::Missing, true).plan(ElevationBackend::Auto)), Some(Tool::Gsudo));
    }

    #[test]
    fn nothing_usable_explains_how_to_fix_it() {
        let err = info(SudoMode::NewWindow, false).plan(ElevationBackend::Auto).unwrap_err();
        assert!(err.contains("인라인"), "{err}");
        assert!(err.contains("gsudo"), "{err}");
        let err = info(SudoMode::DisableInput, false).plan(ElevationBackend::Sudo).unwrap_err();
        assert!(err.contains("입력 닫힘"), "{err}");
    }

    #[test]
    fn a_pinned_tool_is_not_swapped_for_another() {
        assert!(info(SudoMode::Inline, false).plan(ElevationBackend::Gsudo).is_err());
        assert!(info(SudoMode::Disabled, true).plan(ElevationBackend::Sudo).is_err());
    }

    #[test]
    fn an_elevated_app_needs_no_tool() {
        let mut i = info(SudoMode::Missing, false);
        i.app_elevated = true;
        assert_eq!(i.plan(ElevationBackend::Auto), Ok(Plan::Direct));
    }

    #[test]
    fn wrapping_puts_the_shell_after_the_tool() {
        let spec = SpawnSpec::new("pwsh.exe")
            .arg("-NoLogo")
            .arg("-NoExit")
            .cwd(r"C:\work")
            .env("TERM", "xterm-256color")
            .size(120, 40);
        let wrapped = wrap(
            spec,
            &Elevator {
                tool: Tool::Gsudo,
                program: "gsudo.exe".into(),
            },
        );
        assert_eq!(wrapped.program, "gsudo.exe");
        assert_eq!(wrapped.args, ["pwsh.exe", "-NoLogo", "-NoExit"]);
        assert_eq!(wrapped.cwd.as_deref(), Some(r"C:\work"));
        assert_eq!((wrapped.cols, wrapped.rows), (120, 40));
        assert_eq!(wrapped.env.len(), 1);
    }

    #[test]
    fn the_view_carries_a_verdict_for_every_backend() {
        let v = info(SudoMode::NewWindow, true).view();
        assert_eq!(v.backends.auto.tool, Some(Tool::Gsudo));
        assert!(v.backends.gsudo.ok);
        assert!(!v.backends.sudo.ok);
        assert!(v.backends.sudo.reason.as_deref().unwrap().contains("새 창"));

        let json = serde_json::to_value(&v).unwrap();
        assert_eq!(json["sudoMode"], "newWindow", "사실은 펼쳐져 실린다");
        assert_eq!(json["backends"]["auto"]["tool"], "gsudo");
        assert_eq!(json["backends"]["sudo"]["ok"], false);
    }

    #[test]
    fn a_cancelled_uac_prompt_is_recognized() {
        assert!(is_cancelled(Tool::Sudo, 1223));
        assert!(is_cancelled(Tool::Gsudo, 999));
        assert!(!is_cancelled(Tool::Sudo, 0));
        assert!(!is_cancelled(Tool::Gsudo, 1));
    }
}
