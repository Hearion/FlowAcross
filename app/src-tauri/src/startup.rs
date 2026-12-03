//! 开机启动与单实例。
//!
//! - 开机启动用官方插件 `tauri-plugin-autostart`：Windows 写当前用户的 `Run` 注册表项，
//!   macOS 写 `~/Library/LaunchAgents/FlowAcross.plist`。启动项带 [`AUTOSTART_ARG`]，
//!   这样开机自启时只在托盘 / 菜单栏运行，不弹出窗口。
//! - 单实例用 `tauri-plugin-single-instance`：再次打开流界时第二个进程直接退出，
//!   已经在运行的流界把窗口显示到前台。
//! - 开关状态不存配置文件，每次都读系统里实际的注册状态（用户可能在任务管理器或系统设置里改过）。

use std::path::PathBuf;

use flow_core::i18n::tr;
use flow_core::tr;

use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

/// 开机自启时传给流界的参数。
pub const AUTOSTART_ARG: &str = "--autostart";

/// 让正在运行的流界把键鼠切走的命令行参数：`flowacross --switch <目标>`（也接受 `--switch=<目标>`）。
/// 目标见 `Engine::switch_command`。给看不到全局键盘的桌面（Wayland）在合成器里绑快捷键用，
/// 也方便脚本和宏按键调用。
pub const SWITCH_ARG: &str = "--switch";

/// 本次启动是否由开机启动项触发。
pub fn launched_by_autostart() -> bool {
    std::env::args_os().skip(1).any(|a| a == AUTOSTART_ARG)
}

/// 命令行里 `--switch` 的目标；没有这个参数、或后面没跟目标时返回 `None`。
pub fn switch_target(args: &[String]) -> Option<&str> {
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        if arg == SWITCH_ARG {
            return it.next().map(String::as_str).filter(|t| !t.is_empty());
        }
        if let Some(target) = arg
            .strip_prefix(SWITCH_ARG)
            .and_then(|rest| rest.strip_prefix('='))
        {
            return Some(target).filter(|t| !t.is_empty());
        }
    }
    None
}

/// 更新后重新打开时会沿用原来的启动参数。开机自启的流界更新后不应该"消失"，
/// 所以重新打开前留一个标记，下次启动看到标记就照常显示窗口。
fn show_marker(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("show-window-once"))
}

/// 让下一次启动（即使带着 [`AUTOSTART_ARG`]）照常显示窗口。
pub fn show_window_on_next_start(app: &AppHandle) {
    if let Some(p) = show_marker(app) {
        let _ = std::fs::write(p, b"");
    }
}

/// 启动时是否应该隐藏窗口：开机自启且没有"下次显示窗口"的标记。标记读一次就删掉。
pub fn start_hidden(app: &AppHandle) -> bool {
    let forced_show = show_marker(app).is_some_and(|p| std::fs::remove_file(p).is_ok());
    // 流界没在运行时执行 `flowacross --switch …`：照常启动，但不弹出窗口（多半是按快捷键触发的）。
    let args: Vec<String> = std::env::args().skip(1).collect();
    let background = launched_by_autostart() || args.iter().any(|a| a.starts_with(SWITCH_ARG));
    background && !forced_show
}

fn read_state(app: &AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| {
        tracing::warn!(error = %e, "读取开机启动状态失败");
        tr!(
            "无法读取开机启动状态（{e}）。请重新打开流界后再试。",
            "Couldn't read the start at login status ({e}). Reopen FlowAcross and try again."
        )
    })
}

/// 系统里是否已注册开机启动。
#[tauri::command]
pub fn get_autostart(app: AppHandle) -> Result<bool, String> {
    read_state(&app)
}

/// 开启 / 关闭开机启动，返回操作后系统里实际的注册状态。
#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    let result = if enabled {
        manager.enable()
    } else {
        manager.disable()
    };
    if let Err(e) = result {
        tracing::warn!(error = %e, enabled, "修改开机启动失败");
        let action = if enabled {
            tr("开启", "turn on")
        } else {
            tr("关闭", "turn off")
        };
        return Err(tr!(
            "{action}开机启动失败（{e}）。{}",
            "Couldn't {action} start at login ({e}). {}",
            fix_hint()
        ));
    }
    let actual = read_state(&app)?;
    tracing::info!(enabled = actual, "开机启动已更新");
    if actual != enabled {
        return Err(tr!(
            "系统没有接受这次修改，开机启动仍为{}。{}",
            "The system didn't accept the change, and start at login is still {}. {}",
            if actual {
                tr("开启", "on")
            } else {
                tr("关闭", "off")
            },
            fix_hint()
        ));
    }
    Ok(actual)
}

#[cfg(target_os = "windows")]
fn fix_hint() -> &'static str {
    tr(
        "可能是安全软件拦截了修改启动项，请在安全软件里放行流界，或打开「任务管理器 › 启动应用」手动设置 FlowAcross。",
        "Security software may have blocked the change to startup items. Allow FlowAcross in your security software, or open \"Task Manager › Startup apps\" and set FlowAcross manually.",
    )
}

#[cfg(target_os = "macos")]
fn fix_hint() -> &'static str {
    tr(
        "请确认「~/Library/LaunchAgents」文件夹可以写入，或在「系统设置 › 通用 › 登录项」里手动设置流界。",
        "Make sure the \"~/Library/LaunchAgents\" folder is writable, or set FlowAcross manually in \"System Settings › General › Login Items\".",
    )
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn fix_hint() -> &'static str {
    tr(
        "请在系统的开机启动设置里手动设置流界。",
        "Set FlowAcross manually in your system's startup settings.",
    )
}

#[cfg(test)]
mod tests {
    use super::switch_target;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn switch_target_is_read_from_either_form() {
        assert_eq!(
            switch_target(&args(&["flowacross", "--switch", "right"])),
            Some("right")
        );
        assert_eq!(
            switch_target(&args(&["--autostart", "--switch=书房台式机"])),
            Some("书房台式机")
        );
        // 没有目标、没有这个参数。
        assert_eq!(switch_target(&args(&["flowacross", "--switch"])), None);
        assert_eq!(switch_target(&args(&["flowacross", "--switch="])), None);
        assert_eq!(switch_target(&args(&["flowacross", "--autostart"])), None);
        // 别的以它开头的参数不算。
        assert_eq!(switch_target(&args(&["--switcher", "x"])), None);
    }
}
