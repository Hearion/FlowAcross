//! 暴露给界面的 Tauri 命令，都是对 [`Engine`] 的薄封装。状态变化通过 `state` 事件推送。

use std::path::Path;

use flow_core::layout::DeviceId;
use flow_platform::PermissionState;
use tauri::State;

use crate::config::Settings;
use crate::engine::{Engine, StateView, parse_permission};

#[tauri::command]
pub fn get_state(engine: State<'_, Engine>) -> StateView {
    // 界面主动来要（打开窗口、从系统设置回来）：权限状态重新查，不用一秒内的缓存。
    engine.fresh_view()
}

#[tauri::command]
pub fn set_device_name(engine: State<'_, Engine>, name: String) {
    engine.set_device_name(&name);
}

#[tauri::command]
pub fn finish_onboarding(engine: State<'_, Engine>) {
    engine.finish_onboarding();
}

#[tauri::command]
pub fn update_settings(engine: State<'_, Engine>, settings: Settings) {
    // 先换语言再保存：保存后推送的状态和托盘菜单就是新语言。
    crate::apply_language(settings.language);
    engine.update_settings(settings);
}

#[tauri::command]
pub fn set_locked(engine: State<'_, Engine>, locked: bool) {
    engine.set_locked(locked);
}

#[tauri::command]
pub fn set_device_paused(engine: State<'_, Engine>, device: DeviceId, paused: bool) {
    engine.set_device_paused(&device, paused);
}

/// 把键鼠切到指定的设备（本机的 ID 表示回到本机）。失败时返回给用户看的原因。
#[tauri::command]
pub fn switch_to_device(engine: State<'_, Engine>, device: DeviceId) -> Result<(), String> {
    engine.switch_to(&device)
}

/// 设置页开始 / 结束录制快捷键：录制期间不响应任何快捷键，按下的键原样交给界面。
#[tauri::command]
pub fn set_hotkeys_suspended(engine: State<'_, Engine>, suspended: bool) {
    engine.set_hotkeys_suspended(suspended);
}

/// 重新申请系统授权（Linux 的 GNOME / KDE：捕获和控制键鼠要在系统弹窗里同意）。
#[tauri::command]
pub fn retry_authorization(engine: State<'_, Engine>) {
    engine.retry_authorization();
}

/// 请一台已连接的设备点亮屏幕。失败时返回给用户看的原因。
#[tauri::command]
pub fn wake_device(engine: State<'_, Engine>, device: DeviceId) -> Result<(), String> {
    engine.wake_device(&device)
}

/// 拖动设备结束：位移单位为布局空间逻辑点。失败时返回给用户看的原因。
#[tauri::command]
pub fn move_device(
    engine: State<'_, Engine>,
    device: DeviceId,
    dx: f64,
    dy: f64,
    snap: Option<f64>,
) -> Result<(), String> {
    engine.move_device(&device, dx, dy, snap)
}

#[tauri::command]
pub fn pair_with(engine: State<'_, Engine>, device: DeviceId) {
    engine.pair_with(&device);
}

#[tauri::command]
pub fn respond_pairing(engine: State<'_, Engine>, device: DeviceId, accept: bool) {
    engine.respond_pairing(&device, accept);
}

/// 手动连接一台已配对但离线的设备。
#[tauri::command]
pub fn connect_device(engine: State<'_, Engine>, device: DeviceId) {
    engine.connect_device(&device);
}

#[tauri::command]
pub fn remove_device(engine: State<'_, Engine>, device: DeviceId) {
    engine.remove_device(&device);
}

/// 申请权限。macOS 的授权弹窗只会出现一次（拒绝过或问过之后再调用不会有任何反应），
/// 所以申请后仍未授权时，直接打开系统设置里对应的页面。
#[tauri::command]
pub fn request_permission(engine: State<'_, Engine>, kind: String) {
    if let Some(p) = parse_permission(&kind) {
        let perms = flow_platform::permissions();
        perms.request(p);
        if perms.state(p) != PermissionState::Granted {
            let _ = perms.open_settings(p);
        }
    }
    // 新的授权状态通过状态事件推给界面。
    engine.refresh_view();
}

/// 用系统文件管理器打开目录。
pub fn reveal(dir: &Path) {
    let program = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    let _ = std::process::Command::new(program).arg(dir).spawn();
}

#[tauri::command]
pub fn open_logs(engine: State<'_, Engine>) {
    reveal(&engine.data_dir().join("logs"));
}

#[tauri::command]
pub fn open_data_dir(engine: State<'_, Engine>) {
    reveal(engine.data_dir());
}

/// 接收其他设备复制的、等待手动接收的文件。
#[tauri::command]
pub fn accept_files(engine: State<'_, Engine>) {
    engine.accept_files();
}

#[tauri::command]
pub fn cancel_transfer(engine: State<'_, Engine>, id: u64) {
    engine.cancel_transfer(id);
}

/// 从列表中移除已结束的传输。
#[tauri::command]
pub fn dismiss_transfer(engine: State<'_, Engine>, id: u64) {
    engine.dismiss_transfer(id);
}

/// 打开收到的文件所在的文件夹（还没收过文件时先建好）。
#[tauri::command]
pub fn open_received_files(engine: State<'_, Engine>) -> Result<(), String> {
    let dir = engine.receive_dir().ok_or_else(|| {
        flow_core::i18n::tr(
            "找不到本机的下载文件夹。",
            "Couldn't find the Downloads folder on this computer.",
        )
    })?;
    std::fs::create_dir_all(dir).map_err(|e| {
        flow_core::tr!(
            "无法创建文件夹「{}」：{e}",
            "Couldn't create the folder \"{}\": {e}",
            dir.display()
        )
    })?;
    reveal(dir);
    Ok(())
}

/// 开启或关闭低延迟模式（仅 macOS）。第一次开启会弹出管理员授权窗口，放到阻塞线程里等。
#[tauri::command]
pub async fn set_low_latency(engine: State<'_, Engine>, enabled: bool) -> Result<(), String> {
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || engine.set_low_latency(enabled))
        .await
        .map_err(|e| e.to_string())?
}

/// 关闭低延迟模式并移除后台服务（弹出管理员授权窗口）。
#[tauri::command]
pub async fn remove_low_latency(engine: State<'_, Engine>) -> Result<(), String> {
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || engine.remove_low_latency())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_permission_settings(kind: String) -> Result<(), String> {
    let p = parse_permission(&kind)
        .ok_or_else(|| flow_core::i18n::tr("未知的权限类型", "Unknown permission type"))?;
    flow_platform::permissions()
        .open_settings(p)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn dismiss_config_warning(engine: State<'_, Engine>) {
    engine.dismiss_config_warning();
}
