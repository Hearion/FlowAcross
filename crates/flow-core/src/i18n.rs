//! 界面语言：简体中文或英文。
//!
//! 面向用户的文案中英文并排写在代码里：固定的文字用 [`tr`]，带参数的用 [`tr!`](crate::tr) 宏。
//! 当前语言是进程里的一个全局开关，启动时和用户改设置时由应用设置（见 [`resolve`]），
//! 没设置过时是中文。

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

/// 界面实际使用的语言。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Lang {
    Zh,
    En,
}

impl Lang {
    /// 给界面用的代号：`zh` / `en`。
    pub fn code(self) -> &'static str {
        match self {
            Lang::Zh => "zh",
            Lang::En => "en",
        }
    }
}

/// 用户在设置里选的界面语言。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LangPref {
    /// 跟随系统：系统语言是中文时用中文，其他语言一律用英文。
    #[default]
    Auto,
    Zh,
    En,
}

/// 由设置和系统语言（BCP 47 / POSIX 形式，如 `zh-Hans-CN`、`zh_CN.UTF-8`、`en-US`）
/// 决定界面语言。系统语言未知（空字符串）时用英文。
pub fn resolve(pref: LangPref, system: &str) -> Lang {
    match pref {
        LangPref::Zh => Lang::Zh,
        LangPref::En => Lang::En,
        LangPref::Auto => {
            let primary = system
                .split(['-', '_', '.', '@'])
                .next()
                .unwrap_or("")
                .trim();
            if primary.eq_ignore_ascii_case("zh") {
                Lang::Zh
            } else {
                Lang::En
            }
        }
    }
}

static ENGLISH: AtomicBool = AtomicBool::new(false);

/// 切换当前的界面语言。
pub fn set_lang(lang: Lang) {
    ENGLISH.store(lang == Lang::En, Ordering::Relaxed);
}

/// 当前的界面语言。
pub fn lang() -> Lang {
    if is_en() { Lang::En } else { Lang::Zh }
}

/// 当前是否用英文。
pub fn is_en() -> bool {
    ENGLISH.load(Ordering::Relaxed)
}

/// 按当前语言二选一的固定文字。
pub fn tr(zh: &'static str, en: &'static str) -> &'static str {
    if is_en() { en } else { zh }
}

/// 按当前语言二选一并格式化，得到 `String`：`tr!("连接「{name}」失败", "Couldn't connect to \"{name}\"")`。
/// 参数写法和 `format!` 一样（两种语言共用同一组参数）。
#[macro_export]
macro_rules! tr {
    ($zh:literal, $en:literal $(, $($args:tt)*)?) => {
        if $crate::i18n::is_en() {
            format!($en $(, $($args)*)?)
        } else {
            format!($zh $(, $($args)*)?)
        }
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_follows_system_language() {
        for zh in [
            "zh",
            "zh-CN",
            "zh-Hans-CN",
            "zh_TW.UTF-8",
            "ZH-hk",
            "zh_CN@pinyin",
        ] {
            assert_eq!(resolve(LangPref::Auto, zh), Lang::Zh, "{zh}");
        }
        for en in [
            "en-US",
            "en_GB.UTF-8",
            "ja-JP",
            "de",
            "C",
            "POSIX",
            "",
            "zhx",
        ] {
            assert_eq!(resolve(LangPref::Auto, en), Lang::En, "{en}");
        }
    }

    #[test]
    fn explicit_choice_wins() {
        assert_eq!(resolve(LangPref::Zh, "en-US"), Lang::Zh);
        assert_eq!(resolve(LangPref::En, "zh-CN"), Lang::En);
    }

    #[test]
    fn default_is_chinese() {
        // 其他测试断言的是中文文案：这里不改全局开关，只确认默认值。
        assert_eq!(lang(), Lang::Zh);
        assert_eq!(tr("中", "en"), "中");
        let n = 3;
        assert_eq!(tr!("共 {n} 台", "{n} devices"), "共 3 台");
        assert_eq!(tr!("共 {} 台", "{} devices", n + 1), "共 4 台");
    }

    #[test]
    fn codes() {
        assert_eq!(Lang::Zh.code(), "zh");
        assert_eq!(Lang::En.code(), "en");
        assert_eq!(serde_json::to_string(&LangPref::Auto).unwrap(), "\"auto\"");
    }
}
