//! 系统的界面语言。

/// 系统首选的界面语言，BCP 47 或 POSIX 形式（`zh-Hans-CN`、`zh_CN.UTF-8`、`en-US`）；
/// 读不到时是空字符串。交给 `flow_core::i18n::resolve` 判断用中文还是英文。
pub fn system_language() -> String {
    // 环境变量在所有系统上都优先：方便临时用 `LANG=en_US.UTF-8` 之类的方式切换。
    // Linux 只看这些；macOS 和 Windows 从图形界面启动时一般没有，再读系统设置。
    if let Some(v) = env_language() {
        return v;
    }
    platform_language().unwrap_or_default()
}

/// 按 POSIX 的优先顺序读语言环境变量，跳过空值和 `C` / `POSIX`（表示没有设置语言）。
fn env_language() -> Option<String> {
    ["LC_ALL", "LC_MESSAGES", "LANG"]
        .iter()
        .filter_map(|k| std::env::var(k).ok())
        .map(|v| v.trim().to_owned())
        .find(|v| !v.is_empty())
        .filter(|v| !is_posix_default(v))
}

fn is_posix_default(v: &str) -> bool {
    let base = v.split('.').next().unwrap_or(v);
    base.eq_ignore_ascii_case("C") || base.eq_ignore_ascii_case("POSIX")
}

#[cfg(target_os = "macos")]
fn platform_language() -> Option<String> {
    use objc2_foundation::NSLocale;
    let langs = NSLocale::preferredLanguages();
    langs.firstObject().map(|s| s.to_string())
}

#[cfg(windows)]
fn platform_language() -> Option<String> {
    use windows_sys::Win32::Globalization::GetUserDefaultUILanguage;
    // SAFETY: 没有参数，只读系统设置。
    let id = unsafe { GetUserDefaultUILanguage() };
    // LANGID 的低 10 位是主语言；0x04 是中文（简体和繁体都是）。
    Some(if id & 0x3ff == 0x04 { "zh" } else { "en" }.to_owned())
}

#[cfg(not(any(target_os = "macos", windows)))]
fn platform_language() -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn posix_default_is_not_a_language() {
        assert!(is_posix_default("C"));
        assert!(is_posix_default("C.UTF-8"));
        assert!(is_posix_default("POSIX"));
        assert!(!is_posix_default("zh_CN.UTF-8"));
        assert!(!is_posix_default("en_US"));
    }
}
