/**
 * 界面语言：简体中文或英文。文案中英文并排写在用的地方：`t("暂停共享", "Pause sharing")`。
 *
 * 语言在模块加载时就定下来（各处模块顶层的常量里也用 `t`），所以换语言要重新加载页面：
 * 程序端推送的状态里 `lang` 和这里不一样时，记下新语言、重新加载（见 `syncLang`）。
 * 首次打开、还没收到状态时按 WebView 的语言猜。
 */

export type Lang = "zh" | "en";

const STORAGE_KEY = "fa-lang";

function initial(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "zh" || saved === "en") return saved;
  } catch {
    // 读不了本地存储时按浏览器语言。
  }
  const nav = typeof navigator !== "undefined" ? navigator.language : "";
  return nav.toLowerCase().startsWith("zh") ? "zh" : "en";
}

const current: Lang = initial();
if (typeof document !== "undefined") document.documentElement.lang = current === "zh" ? "zh-CN" : "en";

/** 当前的界面语言。 */
export const lang = (): Lang => current;

/** 当前是否用英文。 */
export const isEn = (): boolean => current === "en";

/** 按当前语言二选一。 */
export function t(zh: string, en: string): string {
  return current === "en" ? en : zh;
}

/** 重新加载前要保留的界面位置（例如停在设置页），加载后读一次就清掉。 */
const RESUME_KEY = "fa-lang-resume";

/**
 * 程序端决定的语言（状态里的 `lang`）和当前页面不一样时：记下来、带上 `resume` 重新加载，返回 true。
 * 一样时返回 false。
 */
export function syncLang(want: Lang, resume?: unknown): boolean {
  if (want === current) return false;
  try {
    localStorage.setItem(STORAGE_KEY, want);
    if (resume !== undefined) sessionStorage.setItem(RESUME_KEY, JSON.stringify(resume));
  } catch {
    // 存不下时也照样重新加载：只是下次打开可能再闪一下。
    return false;
  }
  location.reload();
  return true;
}

/** 取出重新加载前保存的界面位置（只取一次）。 */
export function takeResume<T>(): T | null {
  try {
    const raw = sessionStorage.getItem(RESUME_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(RESUME_KEY);
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
