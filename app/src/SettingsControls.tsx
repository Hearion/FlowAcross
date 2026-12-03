// 跨屏、剪贴板、修饰键的设置控件：设置页、文件传输页和快捷键页共用。

import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";
import { api } from "./api";
import { t } from "./i18n";
import { MAPPINGS } from "./LayoutMap";
import type { HoldKey, MacModifier, Settings, UnsupportedView, WinKeysPreset, WinToMacKeys } from "./types";
import { CloseIcon, Kbd, Segmented, Select, Toggle, isMac, useChangeMotion } from "./ui";

/** 设置里的一行：左边标题和说明，右边控件。 */
export function SettingRow({ title, desc, danger, badge, children }: { title: ReactNode; desc?: ReactNode; danger?: boolean; badge?: ReactNode; children?: ReactNode }) {
  return (
    <div className="fa-row">
      <div className="fa-row-text">
        <strong>
          {title}
          {badge}
        </strong>
        {desc && <small className={danger ? "fa-danger-text" : undefined}>{desc}</small>}
      </div>
      {children}
    </div>
  );
}

export const HOLD_OPTIONS: { value: HoldKey; label: string }[] = [
  { value: "none", label: t("不需要", "None") },
  { value: "ctrl", label: isMac ? "⌃" : "Ctrl" },
  { value: "alt", label: isMac ? "⌥" : "Alt" },
  { value: "shift", label: isMac ? "⇧" : "Shift" },
];

/** 设备名称输入框的行为（侧栏和设置页共用）：失去焦点或按回车时保存，名字没变不保存。 */
export function useDeviceNameInput(current: string) {
  const [value, setValue] = useState(current);
  useEffect(() => setValue(current), [current]);
  return {
    value,
    maxLength: 40,
    onChange: (e: ChangeEvent<HTMLInputElement>) => setValue(e.target.value),
    onBlur: () => {
      const name = value.trim();
      if (name !== current) api.setDeviceName(value);
      // 清空（改回系统电脑名）或只多了首尾空格时，保存后名字可能没变，不会有新状态把输入框改回来。
      if (name === "" || name === current) setValue(current);
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      // 输入法用回车上屏时不算（WebKit 这时报的 isComposing 是 false，只能看 keyCode 229）。
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") e.currentTarget.blur();
    },
  };
}

/** 滚轮速度的档位（百分比）。 */
const WHEEL_SPEEDS: { value: string; label: string }[] = [
  { value: "50", label: "0.5×" },
  { value: "100", label: "1×" },
  { value: "150", label: "1.5×" },
  { value: "200", label: "2×" },
  { value: "300", label: "3×" },
];

/** 配置文件里的值不在档位上时（手动改过），显示成最接近的一档。 */
function nearestWheelSpeed(percent: number): string {
  return WHEEL_SPEEDS.reduce((best, o) =>
    Math.abs(Number(o.value) - percent) < Math.abs(Number(best.value) - percent) ? o : best,
  ).value;
}

/** 传输限速的档位，值是 KB/s，0 为不限速。 */
const TRANSFER_LIMITS: { value: string; label: string }[] = [
  { value: "0", label: t("不限", "No limit") },
  { value: "512", label: "0.5" },
  { value: "1024", label: "1" },
  { value: "2048", label: "2" },
  { value: "5120", label: "5" },
  { value: "10240", label: "10" },
];

/** 配置文件里的值不在档位上时（手动改过），显示成最接近的一档；0 只对应「不限」。 */
function nearestTransferLimit(kb: number): string {
  if (!kb) return "0";
  return TRANSFER_LIMITS.slice(1).reduce((best, o) =>
    Math.abs(Number(o.value) - kb) < Math.abs(Number(best.value) - kb) ? o : best,
  ).value;
}

interface Props {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
}

/**
 * `unsupported`：这台电脑的桌面做不到的切换方式和效果（目前只有 Linux 的 Wayland 会话会遇到），
 * 对应的设置直接不显示，引擎也会忽略它们。
 */
export function CrossScreenSettings({ settings: s, update, unsupported: no }: Props & { unsupported: UnsupportedView }) {
  return (
    <>
      {!no.hold_key && (
        <SettingRow title={t("按住按键才跨屏", "Hold a key to cross screens")} desc={t("防止鼠标甩到屏幕边缘时误切", "Prevents accidental switching when the pointer is flung to the screen edge")}>
          <Segmented label={t("按住按键才跨屏", "Hold a key to cross screens")} value={s.hold_key} options={HOLD_OPTIONS} onChange={(v) => update({ hold_key: v })} />
        </SettingRow>
      )}
      {!no.dwell && (
        <SettingRow title={t("贴边停留延迟", "Edge dwell delay")} desc={t("到达接缝边缘后停留片刻再穿越", "Pause briefly at the shared edge before crossing")}>
          <Segmented
            label={t("贴边停留延迟", "Edge dwell delay")}
            value={String(s.dwell_ms) as "0" | "300" | "600"}
            options={[
              { value: "0", label: t("立即", "Instant") },
              { value: "300", label: t("0.3 秒", "0.3 s") },
              { value: "600", label: t("0.6 秒", "0.6 s") },
            ]}
            onChange={(v) => update({ dwell_ms: Number(v) })}
          />
        </SettingRow>
      )}
      <SettingRow title={t("不同尺寸屏幕跨边方式", "Edge mapping for screens of different sizes")} desc={MAPPINGS.find((m) => m.value === s.mapping)?.desc}>
        <Segmented
          label={t("不同尺寸屏幕跨边方式", "Edge mapping for screens of different sizes")}
          value={s.mapping}
          options={MAPPINGS}
          onChange={(v) => update({ mapping: v })}
        />
      </SettingRow>
      <SettingRow title={t("远程滚轮速度", "Remote scroll speed")} desc={t("控制其他电脑时滚轮滚得多快，在这台电脑上设置", "How fast the wheel scrolls when you control other computers. Set it on this computer")}>
        <Segmented label={t("远程滚轮速度", "Remote scroll speed")} value={nearestWheelSpeed(s.wheel_speed)} options={WHEEL_SPEEDS} onChange={(v) => update({ wheel_speed: Number(v) })} />
      </SettingRow>
      <SettingRow title={t("屏幕角落防误触", "Don't switch at screen corners")} desc={t("避免误触触发角、开始菜单，角落不触发跨屏", "Keeps hot corners and the Start menu usable: the pointer doesn't cross at screen corners")}>
        <Toggle label={t("屏幕角落防误触", "Don't switch at screen corners")} checked={s.corner_guard} onChange={(v) => update({ corner_guard: v })} />
      </SettingRow>
      {!no.edge_glow && (
        <SettingRow title={t("跨屏边缘提示", "Edge glow")} desc={t("键鼠来到这台电脑时，进来的那条屏幕边亮一下", "The screen edge lights up briefly where the keyboard and mouse enter this computer")}>
          <Toggle label={t("跨屏边缘提示", "Edge glow")} checked={s.edge_glow} onChange={(v) => update({ edge_glow: v })} />
        </SettingRow>
      )}
    </>
  );
}

const WIN_KEY_PRESETS: { value: WinKeysPreset; label: string }[] = [
  { value: "windows", label: t("Windows 习惯", "Windows style") },
  { value: "mac_position", label: t("Mac 物理键位", "Mac key positions") },
  { value: "direct", label: t("直通不转换", "Pass through") },
  { value: "custom", label: t("自定义", "Custom") },
];

const PRESET_MAPS: Record<Exclude<WinKeysPreset, "custom">, WinToMacKeys> = {
  windows: { ctrl: "command", win: "control", alt: "option" },
  mac_position: { ctrl: "control", win: "option", alt: "command" },
  direct: { ctrl: "control", win: "command", alt: "option" },
};

const PRESET_DESC: Record<WinKeysPreset, string> = {
  windows: t("Ctrl+C 复制、Ctrl+V 粘贴，和在 Windows 上一样", "Ctrl+C copies and Ctrl+V pastes, just like on Windows"),
  mac_position: t("按 Mac 键盘的位置：空格旁边的 Alt 当 ⌘ 用", "Follows Mac key positions: the Alt key next to the space bar acts as ⌘"),
  direct: t("不做转换，和把 PC 键盘直接插在 Mac 上一样", "No conversion, the same as plugging a PC keyboard into the Mac"),
  custom: t("分别指定 Ctrl、Win、Alt 对应 Mac 的哪个键", "Choose which Mac key Ctrl, Win, and Alt each map to"),
};

const MAC_KEYS: { value: MacModifier; label: string }[] = [
  { value: "control", label: "⌃ Control" },
  { value: "option", label: "⌥ Option" },
  { value: "command", label: "⌘ Command" },
];

const PC_KEYS: { key: keyof WinToMacKeys; label: string }[] = [
  { key: "ctrl", label: "Ctrl" },
  { key: "win", label: "Win" },
  { key: "alt", label: "Alt" },
];

/** 应用名在各系统上指什么，写在名单下面。 */
const APP_NAME_HINT: Record<string, string> = {
  MacOs: t("应用名就是它在程序坞和菜单栏里显示的名字，比如 Keynote、Parallels Desktop。", "The app name is the name shown in the Dock and menu bar, such as Keynote or Parallels Desktop."),
  Windows: t("应用名是程序的文件名，不带 .exe，比如 steam、mstsc（远程桌面）。可以在任务管理器的「详细信息」里看到。", "The app name is the program's file name without .exe, such as steam or mstsc (Remote Desktop). You can find it under Details in Task Manager."),
  Linux: t("应用名是窗口的类名，比如 steam、firefox。", "The app name is the window's class name, such as steam or firefox."),
};

/**
 * 按应用或场景自动把键鼠锁定在本机：前台窗口全屏时，或名单里的应用在前台时。
 * `recent`：最近在前台的应用，作为输入框的候选。查不到前台应用的桌面（Wayland）上不显示。
 */
export function AutoLockSetting({ settings: s, update, recent, os }: Props & { recent: string[]; os: string }) {
  const [draft, setDraft] = useState("");
  const apps = s.auto_lock_apps;
  const has = (name: string) => apps.some((a) => a.toLowerCase() === name.toLowerCase());
  const name = draft.trim();
  const add = () => {
    if (!name || has(name)) return;
    update({ auto_lock_apps: [...apps, name] });
    setDraft("");
  };
  return (
    <>
      <SettingRow title={t("全屏时自动锁定在本机", "Auto-lock to this computer in full screen")} desc={t("全屏玩游戏、演示、看视频时，鼠标碰到屏幕边不会切到别的电脑", "When you're gaming, presenting, or watching video in full screen, touching the screen edge won't switch to another computer")}>
        <Toggle label={t("全屏时自动锁定在本机", "Auto-lock to this computer in full screen")} checked={s.auto_lock_fullscreen} onChange={(v) => update({ auto_lock_fullscreen: v })} />
      </SettingRow>
      <div className="fa-panel-stack fa-row-divided">
        <div className="fa-subheading">{t("这些应用在前台时自动锁定在本机，切到别的应用后恢复", "Auto-lock to this computer while these apps are in front; unlocks when you switch to another app")}</div>
        {apps.length > 0 && (
          <div className="fa-app-chips">
            {apps.map((a) => (
              <span className="fa-app-chip" key={a}>
                {a}
                <button type="button" aria-label={t(`移除 ${a}`, `Remove ${a}`)} onClick={() => update({ auto_lock_apps: apps.filter((x) => x !== a) })}>
                  <CloseIcon />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="fa-app-add">
          <span className="fa-text-field">
            <input
              list="recent-apps"
              value={draft}
              maxLength={64}
              placeholder={t("应用名，可以从最近用过的应用里选", "App name, or pick from recently used apps")}
              aria-label={t("要添加的应用名", "App name to add")}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add()}
            />
          </span>
          <datalist id="recent-apps">
            {recent
              .filter((r) => !has(r))
              .map((r) => (
                <option key={r} value={r} />
              ))}
          </datalist>
          <button type="button" className="fa-button" disabled={!name || has(name)} onClick={add}>
            {t("添加应用", "Add app")}
          </button>
        </div>
        <p className="fa-note">{APP_NAME_HINT[os] ?? APP_NAME_HINT.Linux}
          {t("流界自己的窗口在前台时不会锁定；手动的「锁定本机」不受影响。", " Nothing is locked while FlowAcross's own window is in front. Locking to this computer manually isn't affected.")}
        </p>
      </div>
    </>
  );
}

/** 预设换了之后，对应的 Mac 键名滑一下，提示它变了。 */
function ModifierTarget({ label }: { label: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useChangeMotion(ref, label, [{ opacity: 0.52, transform: "translateX(3px)" }, { opacity: 1, transform: "none" }], 200);
  return (
    <span ref={ref} className="fa-modifier-target">
      {label}
    </span>
  );
}

/** 被 PC 键盘控制时修饰键的对应。按键由被控制的 Mac 换算，所以只在 Mac 上显示。 */
export function WinKeysSetting({ settings: s, update }: Props) {
  const preset = s.win_keys;
  const custom = preset === "custom";
  const current = preset === "custom" ? s.win_keys_custom : PRESET_MAPS[preset];
  const pick = (v: WinKeysPreset) =>
    // 切到自定义时从当前预设开始改，不会突然变成别的键位。
    v === "custom" && !custom ? update({ win_keys: v, win_keys_custom: current }) : update({ win_keys: v });

  return (
    <div className="fa-panel-stack">
      <div className="fa-row-head">
        <div>
          <h2 className="fa-panel-title">{t("Windows 键盘在 Mac 上的修饰键", "Modifier keys for a Windows keyboard on Mac")}</h2>
          <div className="fa-panel-sub">{PRESET_DESC[s.win_keys]}</div>
        </div>
        <Segmented label={t("修饰键预设", "Modifier key preset")} value={s.win_keys} options={WIN_KEY_PRESETS} onChange={pick} />
      </div>
      <div className="fa-modifier-grid">
        {PC_KEYS.map(({ key, label }) => (
          <div key={key}>
            <Kbd>{label}</Kbd>
            <span className="fa-modifier-arrow">→</span>
            {custom ? (
              <Select label={t(`${label} 对应 Mac 的`, `Mac key for ${label}`)} value={current[key]} options={MAC_KEYS} onChange={(v) => update({ win_keys_custom: { ...current, [key]: v } })} />
            ) : (
              <ModifierTarget label={MAC_KEYS.find((k) => k.value === current[key])?.label ?? ""} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ClipboardSetting({ settings: s, update }: Props) {
  return (
    <>
      <SettingRow title={t("共享剪贴板", "Share clipboard")} desc={t("在一台电脑复制文字、文件或截图，切到另一台直接粘贴", "Copy text, files, or screenshots on one computer and paste on another")}>
        <Toggle label={t("共享剪贴板", "Share clipboard")} checked={s.clipboard} onChange={(v) => update({ clipboard: v })} />
      </SettingRow>
      <SettingRow title={t("同步复制的文件和截图", "Sync copied files and screenshots")} desc={t("键鼠切过去时自动传输并写入剪贴板，超过 1 GB 需要手动接收", "Transferred and placed on the clipboard automatically when the keyboard and mouse switch over. Anything over 1 GB must be accepted manually")}>
        <Toggle label={t("同步复制的文件和截图", "Sync copied files and screenshots")} checked={s.clipboard && s.clipboard_files} disabled={!s.clipboard} onChange={(v) => update({ clipboard_files: v })} />
      </SettingRow>
    </>
  );
}

/** 文件和图片传输的限速。 */
export function TransferLimitSetting({ settings: s, update }: Props) {
  return (
    <SettingRow title={t("文件传输限速（MB/s）", "File transfer speed limit (MB/s)")} desc={s.transfer_limit_kb ? t("传文件时不超过这个速度，给键鼠留出带宽", "File transfers stay under this speed, leaving bandwidth for the keyboard and mouse") : t("传文件时鼠标发卡的话，选低一点", "If the pointer stutters during file transfers, pick a lower limit")}>
      <Segmented label={t("文件传输限速", "File transfer speed limit")} value={nearestTransferLimit(s.transfer_limit_kb)} options={TRANSFER_LIMITS} onChange={(v) => update({ transfer_limit_kb: Number(v) })} />
    </SettingRow>
  );
}
