// 跨屏与剪贴板的设置控件：主界面侧栏和设置页共用同一套。

import { useEffect, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { api } from "./api";
import type { HoldKey, MacModifier, Settings, UnsupportedView, WinKeysPreset, WinToMacKeys } from "./types";
import { comboLabels } from "./keys";
import { Segmented, Toggle, isMac } from "./ui";

const HOLD_OPTIONS: { value: HoldKey; label: string }[] = [
  { value: "none", label: "不需要" },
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
  { value: "0", label: "不限" },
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
export function CrossScreenSettings({
  settings: s,
  update,
  unsupported: no,
  onHotkeys,
}: Props & { unsupported: UnsupportedView; onHotkeys?: () => void }) {
  const { switch_left: left, switch_right: right } = s.hotkeys;
  // 两个方向的修饰键相同时合起来写（⌃ ⌥ ← →），否则各写各的。
  const shared = left && right && left.mods === right.mods;
  return (
    <>
      {!no.hold_key && (
        <div className="setting">
          <div className="setting-text">
            <span>按住按键才跨屏</span>
            <small>防止鼠标甩到边上时意外切换</small>
          </div>
          <Segmented label="按住按键才跨屏" value={s.hold_key} options={HOLD_OPTIONS} onChange={(v) => update({ hold_key: v })} />
        </div>
      )}
      {!no.dwell && (
        <div className="setting">
          <div className="setting-text">
            <span>贴边停留</span>
            <small>到达边缘后停一下再切换</small>
          </div>
          <Segmented
            label="贴边停留"
            value={String(s.dwell_ms) as "0" | "300" | "600"}
            options={[
              { value: "0", label: "立即" },
              { value: "300", label: "0.3 秒" },
              { value: "600", label: "0.6 秒" },
            ]}
            onChange={(v) => update({ dwell_ms: Number(v) })}
          />
        </div>
      )}
      <div className="setting">
        <div className="setting-text">
          <span>尺寸不同的屏幕</span>
          <small>{s.mapping === "Continuous" ? "只能从两块屏幕相贴的部分穿过" : "整条边都能穿过，按比例对应"}</small>
        </div>
        <Segmented
          label="跨边映射"
          value={s.mapping}
          options={[
            { value: "Continuous", label: "对齐" },
            { value: "Proportional", label: "按比例" },
          ]}
          onChange={(v) => update({ mapping: v })}
        />
      </div>
      <div className="setting">
        <div className="setting-text">
          <span>滚轮速度</span>
          <small>控制其他电脑时滚轮滚得多快，在这台电脑上设置</small>
        </div>
        <Segmented
          label="滚轮速度"
          value={nearestWheelSpeed(s.wheel_speed)}
          options={WHEEL_SPEEDS}
          onChange={(v) => update({ wheel_speed: Number(v) })}
        />
      </div>
      <div className="setting inline">
        <div className="setting-text">
          <span>屏幕角落不切换</span>
          <small>避免误触触发角、开始菜单</small>
        </div>
        <Toggle label="屏幕角落不切换" checked={s.corner_guard} onChange={(v) => update({ corner_guard: v })} />
      </div>
      {!no.edge_glow && (
        <div className="setting inline">
          <div className="setting-text">
            <span>跨屏时显示边缘浮光</span>
            <small>键鼠来到这台电脑时，进来的那条屏幕边亮一下</small>
          </div>
          <Toggle label="跨屏时显示边缘浮光" checked={s.edge_glow} onChange={(v) => update({ edge_glow: v })} />
        </div>
      )}
      {!no.local_hotkey && (
        <div className="setting inline">
          <div className="setting-text">
            <span>快捷键切换</span>
            <small>
              切到左右相邻的电脑
              {onHotkeys && (
                <>
                  ，
                  <button type="button" className="link" onClick={onHotkeys}>
                    修改快捷键
                  </button>
                </>
              )}
            </small>
          </div>
          {shared ? (
            <span className="keys">
              {[...comboLabels(left).slice(0, -1), comboLabels(left).at(-1), comboLabels(right).at(-1)].map((k, i) => (
                <kbd key={i}>{k}</kbd>
              ))}
            </span>
          ) : left || right ? (
            <span className="keys-stack">
              {[left, right].map(
                (c, i) =>
                  c && (
                    <span className="keys" key={i}>
                      {comboLabels(c).map((k, j) => (
                        <kbd key={j}>{k}</kbd>
                      ))}
                    </span>
                  ),
              )}
            </span>
          ) : (
            <span className="row-value">未设置</span>
          )}
        </div>
      )}
    </>
  );
}

const WIN_KEY_PRESETS: { value: WinKeysPreset; label: string }[] = [
  { value: "windows", label: "Windows" },
  { value: "mac_position", label: "Mac 键位" },
  { value: "direct", label: "直通" },
  { value: "custom", label: "自定义" },
];

const PRESET_MAPS: Record<Exclude<WinKeysPreset, "custom">, WinToMacKeys> = {
  windows: { ctrl: "command", win: "control", alt: "option" },
  mac_position: { ctrl: "control", win: "option", alt: "command" },
  direct: { ctrl: "control", win: "command", alt: "option" },
};

const PRESET_DESC: Record<WinKeysPreset, string> = {
  windows: "Ctrl+C 复制、Ctrl+V 粘贴，和在 Windows 上一样",
  mac_position: "按 Mac 键盘的位置：空格旁边的 Alt 当 ⌘ 用",
  direct: "不做转换，和把 PC 键盘直接插在 Mac 上一样",
  custom: "分别指定 Ctrl、Win、Alt 对应 Mac 的哪个键",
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

/** 被 PC 键盘控制时修饰键的对应。按键由被控制的 Mac 换算，所以只在 Mac 上显示。 */
/** 应用名在各系统上指什么，写在名单下面。 */
const APP_NAME_HINT: Record<string, string> = {
  MacOs: "应用名就是它在程序坞和菜单栏里显示的名字，比如 Keynote、Parallels Desktop。",
  Windows: "应用名是程序的文件名，不带 .exe，比如 steam、mstsc（远程桌面）。可以在任务管理器的「详细信息」里看到。",
  Linux: "应用名是窗口的类名，比如 steam、firefox。",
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
      <div className="setting inline">
        <div className="setting-text">
          <span>全屏时锁定在本机</span>
          <small>全屏玩游戏、演示、看视频时，鼠标碰到屏幕边不会切到别的电脑</small>
        </div>
        <Toggle label="全屏时锁定在本机" checked={s.auto_lock_fullscreen} onChange={(v) => update({ auto_lock_fullscreen: v })} />
      </div>
      <div className="setting">
        <div className="setting-text">
          <span>这些应用在前台时锁定在本机</span>
          <small>切到别的应用后自动恢复，不用手动解除</small>
        </div>
        {apps.length > 0 && (
          <ul className="app-list">
            {apps.map((a) => (
              <li key={a}>
                <span>{a}</span>
                <button type="button" className="link" onClick={() => update({ auto_lock_apps: apps.filter((x) => x !== a) })}>
                  移除
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="app-add">
          <input
            className="text-input"
            list="recent-apps"
            value={draft}
            maxLength={64}
            placeholder="应用名，可以从最近用过的应用里选"
            aria-label="要添加的应用名"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          <datalist id="recent-apps">
            {recent
              .filter((r) => !has(r))
              .map((r) => (
                <option key={r} value={r} />
              ))}
          </datalist>
          <button type="button" className="btn small" disabled={!name || has(name)} onClick={add}>
            添加
          </button>
        </div>
        <small className="app-hint">{APP_NAME_HINT[os] ?? APP_NAME_HINT.Linux}流界自己的窗口在前台时不会锁定；手动的「锁定在本机」不受影响。</small>
      </div>
    </>
  );
}

export function WinKeysSetting({ settings: s, update }: Props) {
  const preset = s.win_keys;
  const custom = preset === "custom";
  const current = preset === "custom" ? s.win_keys_custom : PRESET_MAPS[preset];
  const pick = (v: WinKeysPreset) =>
    // 切到自定义时从当前预设开始改，不会突然变成别的键位。
    v === "custom" && !custom ? update({ win_keys: v, win_keys_custom: current }) : update({ win_keys: v });

  return (
    <>
      <div className="setting">
        <div className="setting-text">
          <span>Windows 键盘的修饰键</span>
          <small>{PRESET_DESC[s.win_keys]}</small>
        </div>
        <Segmented label="Windows 键盘的修饰键" value={s.win_keys} options={WIN_KEY_PRESETS} onChange={pick} />
      </div>
      {PC_KEYS.map(({ key, label }) => (
        <div className="setting inline" key={key}>
          <span className="keys">
            <kbd>{label}</kbd>
          </span>
          {custom ? (
            <Segmented
              label={`${label} 对应 Mac 的`}
              value={current[key]}
              options={MAC_KEYS}
              onChange={(v) => update({ win_keys_custom: { ...current, [key]: v } })}
            />
          ) : (
            <span className="row-value">{MAC_KEYS.find((k) => k.value === current[key])?.label}</span>
          )}
        </div>
      ))}
    </>
  );
}

export function ClipboardSetting({ settings: s, update, title = false }: Props & { title?: boolean }) {
  return (
    <>
      <div className="setting inline">
        <div className="setting-text">
          <span className={title ? "panel-title" : undefined}>共享剪贴板</span>
          <small>在一台电脑复制文字、文件或截图，切到另一台直接粘贴</small>
        </div>
        <Toggle label="共享剪贴板" checked={s.clipboard} onChange={(v) => update({ clipboard: v })} />
      </div>
      <div className="setting inline">
        <div className="setting-text">
          <span>复制文件和图片</span>
          <small>键鼠切过去时自动传输，超过 1 GB 需要手动接收</small>
        </div>
        <Toggle
          label="复制文件和图片"
          checked={s.clipboard && s.clipboard_files}
          disabled={!s.clipboard}
          onChange={(v) => update({ clipboard_files: v })}
        />
      </div>
    </>
  );
}

/** 文件和图片传输的限速。 */
export function TransferLimitSetting({ settings: s, update }: Props) {
  return (
    <div className="setting">
      <div className="setting-text">
        <span>文件传输限速（MB/s）</span>
        <small>{s.transfer_limit_kb ? "传文件时不超过这个速度，给键鼠留出带宽" : "传文件时鼠标发卡的话，选低一点"}</small>
      </div>
      <Segmented
        label="文件传输限速"
        value={nearestTransferLimit(s.transfer_limit_kb)}
        options={TRANSFER_LIMITS}
        onChange={(v) => update({ transfer_limit_kb: Number(v) })}
      />
    </div>
  );
}
