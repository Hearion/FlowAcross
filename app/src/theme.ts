// 外观：浅色、深色，或跟随系统。只影响这台电脑的界面，记在本机的 localStorage 里。

import { useSyncExternalStore } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inTauri } from "./api";

export type Theme = "auto" | "light" | "dark";

const KEY = "fa-theme";
const system = typeof matchMedia === "undefined" ? null : matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function read(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "light" || saved === "dark" ? saved : "auto";
  } catch {
    return "auto";
  }
}

let current: Theme = read();

/** 把选的外观用到页面上：样式表按根元素的 data-theme 取颜色。 */
function apply() {
  const dark = current === "dark" || (current === "auto" && !!system?.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** 窗口本身（标题栏、系统画的滚动条和菜单）也跟着换；自动时交还给系统。 */
function applyToWindow() {
  if (!inTauri) return;
  getCurrentWindow()
    .setTheme(current === "auto" ? null : current)
    .catch(() => {});
}

/** 启动时调用一次，要在界面渲染之前。 */
export function initTheme() {
  apply();
  applyToWindow();
  system?.addEventListener("change", apply);
}

export function setTheme(theme: Theme) {
  current = theme;
  try {
    if (theme === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // 存不下来也照样生效，只是下次打开回到自动。
  }
  apply();
  applyToWindow();
  for (const notify of listeners) notify();
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => current,
  );
}
